import {redirect} from "next/navigation";
import {requireAdmin} from "@/lib/acl/require-admin";

export default async function RoutePage() {
    await requireAdmin();
    redirect("/dashboard/admin/audit?category%5Bis%5D=channels&code%5Bis%5D=8501&code%5Bis%5D=8502");
}
