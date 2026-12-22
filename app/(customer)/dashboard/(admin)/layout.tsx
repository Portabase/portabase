import React from "react";
import {requireAdmin} from "@/lib/acl/require-admin";

export default async function Layout({ children }: { children: React.ReactNode }) {
    await requireAdmin();

    return <>{children}</>;
}
