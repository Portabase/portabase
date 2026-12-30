import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import * as drizzleDb from "@/db";
import { db } from "@/db";
import { env } from "@/env.mjs";
import { nextCookies } from "better-auth/next-js";
import {
  admin as adminPlugin,
  openAPI,
  Organization,
  organization,
  twoFactor,
} from "better-auth/plugins";
import {
  ac,
  admin,
  orgAdmin,
  orgMember,
  orgOwner,
  pending,
  superadmin,
  user,
} from "@/lib/auth/permissions";
import { headers } from "next/headers";
import { and, count, eq, isNull } from "drizzle-orm";
import {
  MemberWithUser,
  OrganizationWithMembersAndUsers,
} from "@/db/schema/03_organization";
import { sendEmail } from "@/lib/email";
import { render } from "react-email";
import { withUpdatedAt } from "@/db/utils";
import EmailVerification from "@/components/emails/auth/email-verification";
import EmailForgotPassword from "@/components/emails/auth/email-forgot-password";
import { getDeviceDetails } from "@/utils/detection";
import EmailNewLogin from "@/components/emails/auth/email-new-login";
import { sso } from "@better-auth/sso";
import { SUPPORTED_PROVIDERS } from "@/lib/auth/config";
import { passkey } from "@better-auth/passkey";
import { verifyPasskeyContext } from "@/lib/auth/passkey-context";
import { getOidcProviders } from "./oidc";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { auditPlugin } from "@/features/audit/auth-audit";
import { getOAuthProviders } from "./oauth";
import { logger } from "@/lib/logger";
import { apiKey } from "@better-auth/api-key";
import { isSystemRole } from "@/lib/acl/role";
import { hasUsers } from "@/db/services/user";
import { randomUUID } from "crypto";
import { DEFAULT_ORGANIZATION_SLUG, DEFAULT_ORGANIZATION_SLUG_LOCKED } from "@/features/organizations/constants";
import { trustedProxies } from "@/features/audit/types";

const log = logger.child({ module: "lib/auth" });

const oidcProviders = getOidcProviders();

async function assertBootstrapContext(context: string | null | undefined) {
  if (await hasUsers())
    throw new APIError("FORBIDDEN", {
      message: "Passkey registration requires an authenticated session",
    });
  const payload = context ? verifyPasskeyContext(context) : null;
  if (!payload)
    throw new APIError("BAD_REQUEST", { message: "Invalid passkey context" });
  return payload;
}

const isConfiguredSsoProvider = (providerId: unknown) =>
  oidcProviders.some((provider) => provider.id === providerId);

const isPendingWithAnotherAccount = async (userId: string) => {
  const [existing] = await db
    .select({ id: drizzleDb.schemas.account.id })
    .from(drizzleDb.schemas.account)
    .innerJoin(drizzleDb.schemas.user, eq(drizzleDb.schemas.user.id, drizzleDb.schemas.account.userId))
    .where(and(eq(drizzleDb.schemas.account.userId, userId), eq(drizzleDb.schemas.user.role, "pending")))
    .limit(1);
  return existing !== undefined;
};

const CLAIM_NEVER_SENT = "portabase_linking_disabled";

const UNUSED_SSO_PATHS = [
  "/sso/register",
  "/sso/providers",
  "/sso/get-provider",
  "/sso/update-provider",
  "/sso/delete-provider",
  "/sso/request-domain-verification",
  "/sso/verify-domain",
  "/sso/callback",
  "/sso/saml2/sp/metadata",
];

export const auth = betterAuth({
  onAPIError: {
    errorURL: "/error",
    onError: (error, ctx) => {
      //TODO: capture errors in a monitoring service
    },
  },
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: drizzleDb.schemas,
  }),
  appName: env.PROJECT_NAME!,
  baseURL: env.PROJECT_URL,
  secret: env.PROJECT_SECRET,
  emailAndPassword: {
    enabled: env.AUTH_EMAIL_PASSWORD_ENABLED === "true",
    requireEmailVerification: false,
    sendResetPassword: async ({ user, token }, request) => {
      if (env.AUTH_EMAIL_PASSWORD_ENABLED !== "true") {
        throw new APIError("FORBIDDEN", {
          message: "Password reset is disabled.",
        });
      }
      await sendEmail({
        to: user.email,
        subject: "Reset your password",
        html: await render(
          EmailForgotPassword({
            firstname: user.name!,
            token,
          }),
          {},
        ),
      });
    },
    onPasswordReset: async ({ user }) => {
      await db
        .update(drizzleDb.schemas.user)
        .set(withUpdatedAt({ emailVerified: true }))
        .where(eq(drizzleDb.schemas.user.id, user.id));
    },
  },
  emailVerification: {
    async sendVerificationEmail({ user, url }) {
      await sendEmail({
        to: user.email,
        subject: "Portabase Email Verification",
        html: await render(
          EmailVerification({
            firstname: user.name,
            url: url,
          }),
        ),
      });

      await (
        await auth.$context
      ).internalAdapter.updateUser(user.id, {
        emailVerified: false,
      });
    },
    async afterEmailVerification(user) {
      await (
        await auth.$context
      ).internalAdapter.updateUser(user.id, {
        emailVerified: true,
      });
    },
  },
  socialProviders: getOAuthProviders().reduce<
    Record<string, { clientId: string; clientSecret: string }>
  >((acc, provider) => {
    const configEntry = SUPPORTED_PROVIDERS.find((p) => p.id === provider.id);

    if (!configEntry?.isActive) {
      return acc;
    }

    acc[provider.id] = {
      clientId: provider.client,
      clientSecret: provider.secret,
      ...(provider.id === "apple" && provider.appleBundleIdentifier
        ? { appBundleIdentifier: provider.appleBundleIdentifier }
        : {}),
    };
    return acc;
  }, {}),
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: [
        "credential",
        ...getOAuthProviders().map((p) => p.id),
        ...oidcProviders.map((p) => p.id),
      ],
      allowDifferentEmails: true,
    },
  },
  rateLimit: {
    customRules: {
      "/link-social": { window: 60, max: 10 },
      "/unlink-account": { window: 60, max: 10 },
    },
  },
  disabledPaths: UNUSED_SSO_PATHS,
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const ssoProviderId = ctx.path === "/sign-in/sso" ? ctx.body?.providerId : ctx.path.startsWith("/sso/") ? ctx.params?.providerId : undefined;
      if (ssoProviderId !== undefined && !isConfiguredSsoProvider(ssoProviderId)) {
        throw new APIError("FORBIDDEN", { message: "Unknown SSO provider" });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      const created = ctx.context.returned as { id?: string; configId?: string } | undefined;
      if (ctx.path === "/api-key/create" && created?.configId === "standard" && created.id) {
        await db
          .update(drizzleDb.schemas.apikey)
          .set({ remaining: env.API_RATE_LIMIT, refillAmount: env.API_RATE_LIMIT, refillInterval: 1000 * 60 * 60 })
          .where(and(eq(drizzleDb.schemas.apikey.id, created.id), isNull(drizzleDb.schemas.apikey.refillInterval)));
      }
    }),
  },
  plugins: [
    ...(env.API_ENABLED
      ? [
          apiKey([
            {
              configId: "public",
              defaultPrefix: "pk_",
              rateLimit: {
                enabled: true,
                maxRequests: 100,
                timeWindow: 1000 * 60 * 60,
              },
            },
            {
              configId: "standard",
              defaultPrefix: "sk_",
              enableMetadata: true,
              rateLimit: {
                enabled: false,
                maxRequests: 1000,
                timeWindow: 1000 * 60 * 60,
              },
            },
            {
              configId: "internal",
              defaultPrefix: "int_",
              enableMetadata: true,
              rateLimit: {
                enabled: true,
                maxRequests: 10_000,
                timeWindow: 1000 * 60 * 60,
              },
            },
          ]),
        ]
      : []),
    sso({
      providersLimit: 0,
      trustEmailVerified: true,
      defaultSSO: oidcProviders.map((p) => ({
        oidcConfig: {
          issuer: p.issuerUrl,
          discoveryEndpoint: p.discoveryEndpoint,
          jwksEndpoint: p.jwksEndpoint,
          clientId: p.client,
          clientSecret: p.secret,
          scopes: p.scopes?.split(" ") ?? ["openid", "profile", "email"],
          pkce: p.pkce,
          mapping: {
            emailVerified: p.linksExistingAccounts ? "email_verified" : CLAIM_NEVER_SENT,
            extraFields: {
              groups: "groups",
            },
          },
        },
        providerId: p.id,
        domain: p.host,
        //@ts-ignore
        issuer: p.issuerUrl,
      })),
      provisionUserOnEveryLogin:
        env.AUTH_SYNC_OIDC_ROLES_ON_LOGIN === "true",
      provisionUser: async ({ user: usr, userInfo, provider }) => {
        const existingUser = await db.query.user.findFirst({
          where: eq(drizzleDb.schemas.user.email, usr.email),
        });

        if (existingUser && existingUser.role === "superadmin") {
          return;
        }

        const providerId = provider.providerId;
        const oidcProvider = oidcProviders.find((p) => p.id === providerId);
        if (!oidcProvider) {
          throw new APIError("FORBIDDEN", { message: "Unknown SSO provider" });
        }
        const allowedGroup = oidcProvider.allowedGroup || env.ALLOWED_GROUP;
        const roleMapStr = oidcProvider.roleMap;

        const rawGroups = userInfo?.groups || userInfo?.roles || [];

        const userGroups: string[] = Array.isArray(rawGroups)
          ? rawGroups.reduce((carry: string[], group) => {
              carry.push(String(group).toLowerCase());
              return carry;
            }, [])
          : [String(rawGroups).toLowerCase()];

        let roleToAssign: string | undefined;

        if (roleMapStr) {
          const mappings = roleMapStr.split(",").map((m) => m.split(":"));
          for (const [group, role] of mappings) {
            if (userGroups.includes(group.trim())) {
              roleToAssign = role.trim();
              break;
            }
          }
        }

        if (!roleToAssign && allowedGroup) {
          const hasAccess = userGroups.includes(allowedGroup);

          if (hasAccess) {
            const userCount = (
              await db.select({ count: count() }).from(drizzleDb.schemas.user)
            )[0].count;
            const isSuperadmin = userCount === 0;

            roleToAssign =
              allowedGroup.includes("admin") ||
              allowedGroup.includes("superadmin")
                ? isSuperadmin
                  ? "superadmin"
                  : "admin"
                : "pending";
          }
        }

        if (!roleToAssign && oidcProvider.defaultRole) {
          roleToAssign = oidcProvider.defaultRole;
        }

        if (!isSystemRole(roleToAssign)) {
          console.warn(
            `Access Denied for user ${usr.email}: No matching group/role found in ${providerId} config.`,
          );
          throw new APIError("FORBIDDEN", {
            message: `Access Denied: No matching roles found (${roleToAssign})`,
          });
        }

        const userCount = (
          await db.select({ count: count() }).from(drizzleDb.schemas.user)
        )[0].count;
        if (
          userCount === 0 &&
          (roleToAssign === "admin" || roleToAssign === "superadmin")
        ) {
          roleToAssign = "superadmin";
        }

        if (existingUser) {
          await db
            .update(drizzleDb.schemas.user)
            .set({ role: roleToAssign, ...(userInfo?.emailVerified === true && { emailVerified: true }) })
            .where(eq(drizzleDb.schemas.user.id, existingUser.id));
        } else {
          return {
            ...usr,
            role: roleToAssign,
          };
        }
      },
    }),
    ...(env.AUTH_PASSKEY_ENABLED === "true"
      ? [
          passkey({
            rpName: env.PROJECT_NAME || "Portabase",
            rpID: env.PROJECT_URL
              ? new URL(env.PROJECT_URL).hostname
              : "localhost",
            registration: {
              requireSession: false,
              resolveUser: async ({ context }) => {
                const payload = await assertBootstrapContext(context);
                return {
                  id: randomUUID(),
                  name: payload.name,
                  displayName: payload.email,
                };
              },
              afterVerification: async ({ ctx, context }) => {
                if (!context) return;
                const payload = await assertBootstrapContext(context);
                const newUser = await ctx.context.internalAdapter.createUser(
                  {
                    name: payload.name,
                    email: payload.email,
                    emailVerified: true,
                  },
                  { method: "passkey" },
                );
                return { userId: newUser.id };
              },
            },
          }),
        ]
      : []),
    openAPI(),
    twoFactor(),
    organization({
      ac,
      roles: {
        owner: orgOwner,
        admin: orgAdmin,
        member: orgMember,
      },
      disableOrganizationDeletion: true,
      organizationHooks: {
        beforeUpdateOrganization: async ({ organization: data, member }) => {
          if (data.slug === undefined || data.slug === DEFAULT_ORGANIZATION_SLUG) return;
          const current = await db.query.organization.findFirst({
            where: eq(drizzleDb.schemas.organization.id, member.organizationId),
            columns: { slug: true },
          });
          if (current?.slug === DEFAULT_ORGANIZATION_SLUG) {
            throw new APIError("BAD_REQUEST", { message: DEFAULT_ORGANIZATION_SLUG_LOCKED });
          }
        },
      },
    }),
    adminPlugin({
      adminRoles: ["admin", "superadmin"],
      defaultRole: "pending",
      ac,
      roles: {
        admin,
        user,
        pending,
        superadmin,
      },
    }),
    auditPlugin(),
    nextCookies(),
  ],
  advanced: {
    database: {
      generateId: false,
    },
    ipAddress: {
      trustedProxies: trustedProxies(),
    },
    cookies: {
      state: {
        attributes: {
          sameSite: "none",
          secure: true,
        },
      },
    },
  },
  user: {
    deleteUser: {
      enabled: true,
    },
    changeEmail: {
      enabled: true,
    },
    additionalFields: {
      deletedAt: {
        type: "number",
        nullable: true,
        required: false,
      },
      theme: {
        type: "string",
        required: false,
        input: true,
      },
      lastConnectedAt: {
        type: "date",
        required: false,
        input: false,
      },
      lastChangedPasswordAt: {
        type: "date",
        required: false,
        input: false,
      },
    },
  },
  databaseHooks: {
    account: {
      create: {
        before: async (account) => {
          const provider = SUPPORTED_PROVIDERS.find(
            (p) => p.id === account.providerId,
          );

          if (provider && provider.allowLinking === false) {
            throw new APIError("FORBIDDEN", {
              message: "Linking is disabled for this provider.",
            });
          }

          if (account.providerId !== "credential" && await isPendingWithAnotherAccount(account.userId)) {
            throw new APIError("FORBIDDEN", {
              code: "account_not_linked",
              message: "This account waits for approval and cannot be linked yet.",
            });
          }
        },
      },
    },
    user: {
      update: {
        async before(user, context) {
          if ("role" in user && !isSystemRole(user.role)) {
            throw new APIError("BAD_REQUEST", { message: "Invalid role" });
          }
          if (
            context &&
            user.role === "superadmin" &&
            context.context.session?.user.role !== "superadmin"
          ) {
            throw new APIError("FORBIDDEN", {
              message: "You are not allowed to perform this action",
            });
          }
          if (env.AUTH_EMAIL_PASSWORD_ENABLED !== "true") {
            if (user.password || user.lastChangedPasswordAt) {
              throw new APIError("FORBIDDEN", {
                message: "Password updates are disabled",
              });
            }
          }
          return {
            data: user,
          };
        },
      },
      create: {
        async before(user) {
          if (user.role !== undefined && !isSystemRole(user.role)) {
            throw new APIError("BAD_REQUEST", { message: "Invalid role" });
          }
          const userCount = (
            await db.select({ count: count() }).from(drizzleDb.schemas.user)
          )[0].count;

          if (env.AUTH_SIGNUP_ENABLED !== "true" && userCount > 0) {
            throw new APIError("FORBIDDEN", {
              message: "Sign up is disabled",
            });
          }

          if (env.SKIP_ONBOARDING === "false" && userCount > 0) {
            const settings = await db.query.setting.findFirst();
            if (!settings?.onboarding) {
              throw new APIError("FORBIDDEN", {
                message:
                  "Registration is disabled: onboarding not yet completed.",
              });
            }
          }

          const role = userCount === 0 ? "superadmin" : "pending";

          return {
            data: {
              ...user,
              role,
            },
          };
        },
        async after(user) {
          const userCount = (
            await db.select({ count: count() }).from(drizzleDb.schemas.user)
          )[0].count;
          if (userCount !== 1) return;

          const defaultOrgSlug = "default";
          const defaultOrg = await db.query.organization.findFirst({
            where: eq(drizzleDb.schemas.organization.slug, defaultOrgSlug),
          });

          if (defaultOrg) {
            await db.insert(drizzleDb.schemas.member).values({
              userId: user.id,
              organizationId: defaultOrg.id,
              role: "owner",
            });
          } else {
            console.warn(
              "Default organization not found. Cannot assign member.",
            );
          }
        },
      },
    },
    session: {
      create: {
        before: async (session, context) => {
          const userId = session.userId;

          const memberships = await db.query.member.findMany({
            where: eq(drizzleDb.schemas.member.userId, userId),
          });

          const url =
            context?.request?.url || context?.headers?.get("referer") || "";

          let providerId: string | undefined;

          if (url) {
            const urlPath = new URL(url).pathname;
            const pathParts = urlPath.split("/");
            const lastPathPart = pathParts[pathParts.length - 1];

            if (urlPath.startsWith("/api/auth/sso/callback/")) {
              providerId = lastPathPart;
            } else if (urlPath.startsWith("/api/auth/callback/")) {
              providerId = lastPathPart;
            }
          }

          return {
            data: {
              activeOrganizationId: memberships[0]?.organizationId,
              providerId: providerId,
            },
          };
        },
        after: async (session) => {
          const user = await db.query.user.findFirst({
            where: eq(drizzleDb.schemas.user.id, session.userId),
          });

          if (!user) return;

          const createdAtDiff =
            new Date(session.createdAt).getTime() -
            new Date(user.createdAt).getTime();

          if (createdAtDiff < 5000) {
            log.debug(
              `Skipping new login email for freshly created user ${user.email}`,
            );
            return;
          }

          const lastDiff = user.lastConnectedAt
            ? new Date(session.createdAt).getTime() -
              new Date(user.lastConnectedAt).getTime()
            : Infinity;

          if (lastDiff < 30000) return;

          if (user.role === "pending") return;

          const deviceInfo = getDeviceDetails(session.userAgent);

          try {
            await sendEmail({
              to: user.email,
              subject: "New login to your account",
              html: await render(
                EmailNewLogin({
                  firstname: user.name!,
                  os: deviceInfo.os,
                  browser: deviceInfo.browser,
                  ipAddress: session.ipAddress!,
                }),
                {},
              ),
            });
          } catch (error) {
            log.error(
              {
                userId: user.id,
                details: "Please Check your env variables or system config",
                email: user.email,
                error,
              },
              "sendEmail failed",
            );
          }

          (await auth.$context).internalAdapter.updateUser(user.id, {
            lastConnectedAt: new Date(),
          });
        },
      },
    },
  },
  session: {
    additionalFields: {
      activeOrganizationId: {
        type: "string",
        required: false,
      },
      providerId: {
        type: "string",
        required: false,
      },
    },
  },
  trustedOrigins: async (request) => {
    const trustedOrigins = await queryTrustedDomains();
    return trustedOrigins;
  },
});

const queryTrustedDomains = async (): Promise<string[]> => {
  const envDomains = env.TRUSTED_DOMAINS || "";
  const domains = envDomains
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);

  if (env.PROJECT_URL) domains.push(env.PROJECT_URL);
  domains.push("http://app");

  return domains;
};

export const createUser = async (
  name: string,
  email: string,
  password: string,
  role: "user" | "pending" | "admin" | "superadmin" = "pending",
) => {
  return await auth.api.createUser({
    headers: await headers(),
    body: {
      name,
      email,
      password,
      role,
    },
  });
};

export const getSession = async () => {
  return await auth.api.getSession({
    headers: await headers(),
  });
};

export const getAccounts = async () => {
  return await auth.api.listUserAccounts({
    headers: await headers(),
  });
};

export const getOrganization = async ({
  organizationId,
  organizationSlug,
}: {
  organizationId?: string;
  organizationSlug?: string;
} = {}): Promise<OrganizationWithMembersAndUsers | null> => {
  const query =
    organizationId != null
      ? { organizationId }
      : organizationSlug != null
        ? { organizationSlug }
        : undefined;

  try {
    const response = await auth.api.getFullOrganization({
      headers: await headers(),
      ...(query ? { query } : {}),
    });

    return response as OrganizationWithMembersAndUsers;
  } catch (e) {
    console.error(e);
    return null;
  }
};

export const getApiKeys = async () => {
  return await auth.api.listApiKeys({
    headers: await headers(),
  });
};

export const createApiKey = async (name: string) => {
  return await auth.api.createApiKey({
    body: {
      name,
      configId: "standard",
    },
    headers: await headers(),
  });
};

export const deleteApiKey = async (keyId: string) => {
  await auth.api.deleteApiKey({
    body: {
      keyId: keyId,
      configId: "standard",
    },
    headers: await headers(),
  });
};

export const getPasskeys = async () => {
  if (env.AUTH_PASSKEY_ENABLED !== "true") return [];
  const passkeys = await auth.api.listPasskeys({
    headers: await headers(),
  });

  return passkeys;
};

export const revokePasskey = async (e: string) => {
  if (env.AUTH_PASSKEY_ENABLED !== "true") return;
  await auth.api.deletePasskey({
    body: {
      id: e,
    },
    headers: await headers(),
  });
};

export const listOrganizations = async (): Promise<Organization[] | null> => {
  try {
    return (await auth.api.listOrganizations({
      headers: await headers(),
    })) as Organization[];
  } catch (e) {
    return null;
  }
};

export const getLastOrganizationOrFirst = async (userId: string) => {
  try {
    const organizations = await db.query.organization.findMany({
      where: eq(drizzleDb.schemas.member.userId, userId),
    });

    if (organizations.length > 0) {
      return organizations[0].id;
    }

    return null;
  } catch (e) {
    return null;
  }
};

export const createOrganization = async (name: string, slug: string) => {
  try {
    return await auth.api.createOrganization({
      headers: await headers(),
      body: {
        name,
        slug,
      },
    });
  } catch (e: any) {
    const errorMessage =
      e?.response?.data?.message || e?.message || "Unknown auth error";
    const status = e?.response?.status || 500;

    console.error("Auth API createOrganization error:", {
      message: errorMessage,
      status,
      raw: e,
    });

    throw {
      name: "AuthCreateOrganizationError",
      message: errorMessage,
      status,
      cause: e,
    };
  }
};

export const checkSlugOrganization = async (slug: string) => {
  try {
    const { status } = await auth.api.checkOrganizationSlug({
      headers: await headers(),
      body: {
        slug,
      },
    });

    return status;
  } catch {}
};

export const getActiveMember = async () => {
  try {
    const member = await auth.api.getActiveMember({
      headers: await headers(),
    });

    return member as MemberWithUser;
  } catch (e) {
    if (e instanceof APIError && e.body?.code === "NO_ACTIVE_ORGANIZATION") return;
    log.error({ error: e }, "Auth error");
  }
};

export const setActiveOrganization = async (slug: string) => {
  try {
    return await auth.api.setActiveOrganization({
      headers: await headers(),
      body: {
        organizationSlug: slug,
      },
    });
  } catch {}
};
