import "server-only";
import {notFound} from "next/navigation";
import {currentUser} from "@/lib/auth/current-user";

/** First call of every admin page. */
export async function requireAdmin() {
    const user = await currentUser();
    if (user?.role !== "superadmin" && user?.role !== "admin") {
        notFound();
    }
    return user;
}
