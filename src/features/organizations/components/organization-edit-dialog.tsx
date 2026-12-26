"use client";

import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import {OrganizationForm} from "@/features/organizations/components/organization-form";
import {useState} from "react";
import {buttonVariants} from "@/components/ui/button";
import {GearIcon} from "@radix-ui/react-icons";
import {OrganizationWithMembers} from "@/db/schema/03_organization";
import {User} from "@/db/schema/02_user";
import type {MemberOption} from "@/features/organizations/actions/find-user.action";
import {useRouter} from "next/navigation";
import {getOrganizationDisplayName} from "@/features/organizations/utils/get-organization-display-name";

type EditOrganizationDialogProps = {
    organization: OrganizationWithMembers;
    users: MemberOption[];
    listsEveryUser: boolean;
    currentUser: User;
};

export const EditOrganizationDialog = ({
                                           organization,
                                           users,
                                           listsEveryUser,
                                           currentUser,
                                       }: EditOrganizationDialogProps) => {
    const [open, setOpen] = useState(false);
    const [isDirty, setIsDirty] = useState(false);
    const router = useRouter();

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <div className={buttonVariants({variant: "outline", className: "cursor-pointer"})}>
                    <GearIcon className="w-7 h-7"/>
                </div>
            </DialogTrigger>
            <DialogContent
                onOpenAutoFocus={(e) => e.preventDefault()}
                preventOutsideClose={isDirty}
            >
                <DialogHeader>
                    <DialogTitle>Edit {getOrganizationDisplayName(organization)}</DialogTitle>
                </DialogHeader>
                <OrganizationForm
                    onDirtyChange={setIsDirty}
                    onSuccess={() => {
                        setOpen(false)
                        router.refresh()
                    }}
                    defaultValues={organization}
                    users={users}
                    listsEveryUser={listsEveryUser}
                    currentUser={currentUser}
                />
            </DialogContent>
        </Dialog>
    );
};
