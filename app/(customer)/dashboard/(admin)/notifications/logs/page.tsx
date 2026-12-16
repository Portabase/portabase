import {redirect} from "next/navigation";

export default function RoutePage() {
    redirect("/dashboard/admin/audit?category%5Bis%5D=channels&code%5Bis%5D=8501&code%5Bis%5D=8502");
}
