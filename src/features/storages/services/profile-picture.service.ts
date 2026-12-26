import "server-only";
import {and, eq, sql} from "drizzle-orm";
import {db, schemas} from "@/db";
import {isUUID} from "@/utils/text";

const PICTURE_NAME = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[^./\\]+$/i;

const {member, storageChannel, user} = schemas;

export async function isVisibleProfilePicture(userId: string, fileName: string, storageId: string): Promise<boolean> {
    if (!PICTURE_NAME.test(fileName) || !isUUID(storageId)) return false;
    const channel = await db.query.storageChannel.findFirst({
        where: eq(storageChannel.id, storageId),
        columns: {organizationId: true},
    });
    if (!channel) return false;
    if (channel.organizationId) {
        const [membership] = await db.select({id: member.id}).from(member)
            .where(and(eq(member.userId, userId), eq(member.organizationId, channel.organizationId)));
        if (!membership) return false;
    }
    const address = `/api/files/images/${fileName}?storageId=${storageId}`;
    const [profile] = await db.select({id: user.id}).from(user)
        .where(sql`right(${user.image}, ${address.length}) = ${address}`)
        .limit(1);
    return profile !== undefined;
}
