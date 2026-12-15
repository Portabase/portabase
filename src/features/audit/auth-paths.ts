import type {AuditTargetType} from "@/features/audit/types";

type BodyValue = (body: any, params: Record<string, string | undefined>) => unknown;

export type AuthAuditPath = {
    code: number;
    failureCode?: number;
    when?: (body: any) => boolean;
    target?: AuditTargetType;
    targetId?: "self" | BodyValue;
    targetFromResult?: (returned: any) => string | undefined;
    targetFromVerification?: (body: any) => string | undefined;
    secondFactor?: boolean;
    organizationId?: BodyValue;
    input?: (body: any, params: Record<string, string | undefined>) => Record<string, unknown>;
    withSession?: (user: {twoFactorEnabled?: boolean | null}) => AuthAuditPath | null;
    onlyFailures?: boolean;
};

const signIn = (input?: AuthAuditPath["input"]): AuthAuditPath => ({code: 1001, failureCode: 1002, input});
const secondFactor = (input: AuthAuditPath["input"]): AuthAuditPath => ({...signIn(input), secondFactor: true});
const self = (code: number, input?: AuthAuditPath["input"]): AuthAuditPath => ({code, target: "user", targetId: "self", input});
const userFromBody = (code: number): AuthAuditPath => ({code, target: "user", targetId: (body) => body?.userId});
const secondFactorOrEnrollment = (factor: string): AuthAuditPath => ({
    ...secondFactor(() => ({factor})),
    withSession: (user) => (user.twoFactorEnabled ? null : {...self(1020, () => ({factor})), failureCode: 1020}),
});

export const AUTH_AUDIT_PATHS: Record<string, AuthAuditPath> = {
    "/sign-in/email": signIn((body) => ({email: body?.email})),
    "/callback/:id": signIn((_, params) => ({provider: params?.id})),
    "/sso/callback/:providerId": signIn((_, params) => ({provider: params?.providerId})),
    "/sso/callback": signIn(() => ({provider: "sso"})),
    "/passkey/verify-authentication": signIn(() => ({provider: "passkey"})),
    "/two-factor/verify-totp": secondFactorOrEnrollment("totp"),
    "/two-factor/verify-otp": secondFactorOrEnrollment("otp"),
    "/sign-up/email": {code: 2001, target: "user", targetFromResult: (returned) => returned?.user?.id, input: (body) => ({email: body?.email})},
    "/sign-out": {code: 1003},
    "/change-password": self(1010),
    "/request-password-reset": {code: 1011, input: (body) => ({email: body?.email})},
    "/reset-password": {code: 1012, target: "user", targetFromVerification: (body) => (body?.token ? `reset-password:${body.token}` : undefined)},
    "/change-email": self(1013, (body) => ({newEmail: body?.newEmail})),
    "/two-factor/enable": {...self(1020), onlyFailures: true},
    "/two-factor/disable": self(1021),
    "/two-factor/generate-backup-codes": self(1022),
    "/two-factor/verify-backup-code": {code: 1023, failureCode: 1002, secondFactor: true},
    "/passkey/verify-registration": self(1030),
    "/passkey/delete-passkey": self(1031, (body) => ({passkeyId: body?.id})),
    "/revoke-session": self(1040),
    "/revoke-sessions": self(1041),
    "/revoke-other-sessions": self(1041),
    "/link-social": {...self(1050, (body) => ({provider: body?.provider})), when: (body) => Boolean(body?.idToken)},
    "/unlink-account": {code: 1051, target: "account", targetId: (body) => body?.accountId},
    "/api-key/create": {code: 1060, target: "api_key", targetFromResult: (returned) => returned?.id},
    "/api-key/delete": {code: 1061, target: "api_key", targetId: (body) => body?.keyId},
    "/update-user": self(2002),
    "/admin/create-user": {code: 2001, target: "user", targetFromResult: (returned) => returned?.user?.id},
    "/admin/update-user": userFromBody(2002),
    "/admin/set-role": userFromBody(2003),
    "/admin/ban-user": {...userFromBody(2004), input: (body) => ({banReason: body?.banReason, banExpiresIn: body?.banExpiresIn})},
    "/admin/unban-user": userFromBody(2005),
    "/admin/remove-user": userFromBody(2006),
    "/admin/impersonate-user": userFromBody(2007),
    "/admin/set-user-password": userFromBody(1010),
    "/admin/revoke-user-session": {code: 1040},
    "/admin/revoke-user-sessions": userFromBody(1041),
    "/organization/create": {code: 3001, target: "organization", targetFromResult: (returned) => returned?.id},
    "/organization/update": {code: 3002, target: "organization", targetId: (body) => body?.organizationId},
    "/organization/remove-member": {code: 3011, organizationId: (body) => body?.organizationId, input: (body) => ({member: body?.memberIdOrEmail})},
    "/organization/update-member-role": {code: 3012, target: "member", targetId: (body) => body?.memberId, organizationId: (body) => body?.organizationId, input: (body) => ({role: body?.role})},
    "/organization/invite-member": {code: 3013, organizationId: (body) => body?.organizationId, input: (body) => ({email: body?.email, role: body?.role})},
    "/organization/accept-invitation": {code: 3014, target: "invitation", targetId: (body) => body?.invitationId},
    "/organization/leave": {code: 3011, target: "organization", targetId: (body) => body?.organizationId},
};
