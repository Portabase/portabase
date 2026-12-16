"use client";

import {useState} from "react";
import {EmptyStatePlaceholder} from "@/components/common/empty-state-placeholder";
import {CreateOrganizationModal} from "@/features/organizations/components/organization-create-modal";

export function NoOrganizationPlaceholder() {
    const [open, setOpen] = useState(false);

    return (
        <>
            <CreateOrganizationModal open={open} onOpenChange={setOpen} onSuccess={() => window.location.reload()}/>
            <EmptyStatePlaceholder
                className="h-64"
                onClick={() => setOpen(true)}
                text="You are not a member of any organization yet. Create one, or ask an administrator to add you."
            />
        </>
    );
}
