import { createSafeActionClient } from "next-safe-action";
import { currentUser } from "@/lib/auth/current-user";
import { computeSystemPermissions } from "@/lib/acl/system-acl";
import { auditMetadataSchema, deniedStore, recordRefusedSession, runAudited, userActor } from "@/features/audit/action-audit";

export class ActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionError";
  }
}

export class ForbiddenError extends ActionError {
  constructor(message = "You are not allowed to perform this action") {
    super(message);
    this.name = "ForbiddenError";
  }
}

const handleReturnedServerError = (error: Error) => {
  const store = deniedStore.getStore();
  if (store) store.denied = error instanceof ForbiddenError;
  if (error instanceof ActionError) {
    return error.message;
  } else {
    return "An unexpected error occurred.";
  }
};

export const action = createSafeActionClient({
  handleServerError: handleReturnedServerError,
  defineMetadataSchema: () => auditMetadataSchema,
});

export const publicAction = action.use(({ next, metadata, clientInput }) =>
  runAudited(metadata.audit, userActor(null), clientInput, () => next()),
);

export const userAction = action
  .use(async ({ next }) => {
    const user = await currentUser();
    if (!user) {
      await recordRefusedSession(null);
      throw new ActionError("You must be logged in");
    }
    // Same eligibility rule as proxy.ts: pending (unapproved) and banned accounts hold a session but no rights.
    if (user.banned || user.role === "pending") {
      await recordRefusedSession(user);
      throw new ActionError("Your account is not allowed to perform this action");
    }
    return next({ ctx: { user } });
  })
  .use(({ next, ctx, metadata, clientInput }) =>
    runAudited(metadata.audit, userActor(ctx.user), clientInput, () => next()),
  );

/** Instance admins (superadmin or admin): the same rule as the `(admin)` dashboard layout. */
export const systemAdminAction = userAction.use(async ({ next, ctx }) => {
  const permissions = computeSystemPermissions(ctx.user);
  if (!permissions.isSuperAdmin && !permissions.isAdmin) {
    throw new ForbiddenError();
  }
  return next({ ctx: { permissions } });
});

export const superAdminAction = userAction.use(async ({ next, ctx }) => {
  const permissions = computeSystemPermissions(ctx.user);
  if (!permissions.canAccessSystem) {
    throw new ForbiddenError();
  }
  return next({ ctx: { permissions } });
});
