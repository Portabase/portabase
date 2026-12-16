import "server-only";
import { db } from "@/db";
import { eq } from "drizzle-orm";
import * as drizzleDb from "@/db";
import { createTransporter, isSmtpConfigured } from "@/lib/email/helpers";
import { Payload } from "@/lib/email/types";
import { env } from "@/env.mjs";

export const sendEmail = async (data: Payload) => {
  const settings = await db
    .select()
    .from(drizzleDb.schemas.setting)
    .where(eq(drizzleDb.schemas.setting.name, "system"))
    .then((res) => res[0]);

  if (!settings) {
    throw new Error("SMTP system settings not found.");
  }

  if (!isSmtpConfigured(settings)) {
    console.warn("Incomplete SMTP settings. Email not sent.");
    return;
  }

  const emailsArray = data.to.split(",").map((email) => email.trim());

  const transporter = createTransporter({
    host: settings.smtpHost,
    port: Number(settings.smtpPort),
    user: settings.smtpUser,
    pass: settings.smtpPassword,
    from: settings.smtpFrom,
    secure: settings.smtpSecure ?? false,
    allowSelfSigned: env.SMTP_ALLOW_SELF_SIGNED,
  });
  await transporter.verify();

  return await transporter.sendMail({
    to: emailsArray,
    from: settings.smtpFrom,
    subject: data.subject,
    html: data.html,
  });
};
