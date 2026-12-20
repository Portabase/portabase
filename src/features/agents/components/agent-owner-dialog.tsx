"use client";

import {useState} from "react";
import {useRouter} from "next/navigation";
import {useMutation} from "@tanstack/react-query";
import {ArrowRightLeft} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Checkbox} from "@/components/ui/checkbox";
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger} from "@/components/ui/dialog";
import {Label} from "@/components/ui/label";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {changeAgentOwnerAction} from "@/features/agents/actions/agent-owner.action";

type OrganizationOption = {id: string; name: string};

export type AgentOwnerDialogProps = {
    agentId: string;
    currentOwner: OrganizationOption | null;
    linkedOrganizations: OrganizationOption[];
    organizations: OrganizationOption[];
};

const SYSTEM_OWNER = "system";

export const AgentOwnerDialog = ({agentId, currentOwner, linkedOrganizations, organizations}: AgentOwnerDialogProps) => {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [selectedOwner, setSelectedOwner] = useState<string>("");
    const [keepPreviousOwnerLinked, setKeepPreviousOwnerLinked] = useState(true);
    const ownerOptions = [
        ...(currentOwner ? [{id: SYSTEM_OWNER, name: "System (instance)"}] : []),
        ...organizations.filter((organization) => organization.id !== currentOwner?.id),
    ];
    const movesToSystem = selectedOwner === SYSTEM_OWNER;
    const movesToOrganization = selectedOwner !== "" && !movesToSystem;
    const blockingOrganizations = movesToOrganization && !currentOwner
        ? linkedOrganizations.filter((organization) => organization.id !== selectedOwner)
        : [];

    const mutation = useMutation({
        mutationFn: () => changeAgentOwnerAction({
            agentId,
            ownerOrganizationId: selectedOwner === SYSTEM_OWNER ? null : selectedOwner,
            keepPreviousOwnerLinked,
        }),
        onSuccess: (result) => {
            const outcome = result?.data;
            if (outcome?.success) {
                toast.success(outcome.actionSuccess?.message);
                setOpen(false);
                router.refresh();
                return;
            }
            toast.error(outcome?.actionError?.message ?? result?.serverError ?? "Failed to change the agent owner.");
        },
    });

    return (
        <Dialog open={open} onOpenChange={(nextOpen) => {
            if (nextOpen) {
                setSelectedOwner("");
                setKeepPreviousOwnerLinked(true);
            }
            setOpen(nextOpen);
        }}>
            <DialogTrigger asChild>
                <Button variant="outline">
                    <ArrowRightLeft/> Change owner
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Change owner</DialogTitle>
                    <DialogDescription>
                        Owner now: {currentOwner?.name ?? "System (instance)"}. The agent keeps its key, databases and history. An organization&apos;s agent belongs to that organization only; a system agent can be shared with several organizations, which only view it.
                    </DialogDescription>
                </DialogHeader>
                <div className="flex flex-col gap-4">
                    <div className="flex flex-col gap-2">
                        <Label htmlFor="agent-new-owner">New owner</Label>
                        <Select value={selectedOwner} onValueChange={setSelectedOwner}>
                            <SelectTrigger id="agent-new-owner" className="w-full">
                                <SelectValue placeholder="Select the new owner"/>
                            </SelectTrigger>
                            <SelectContent>
                                {ownerOptions.map((option) => (
                                    <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    {currentOwner && movesToSystem && (
                        <div className="flex items-start gap-2">
                            <Checkbox
                                id="agent-keep-previous-owner"
                                checked={keepPreviousOwnerLinked}
                                onCheckedChange={(checked) => setKeepPreviousOwnerLinked(checked === true)}
                            />
                            <div className="flex flex-col gap-1">
                                <Label htmlFor="agent-keep-previous-owner">Keep {currentOwner.name} linked</Label>
                                <p className="text-xs text-muted-foreground">
                                    Checked, {currentOwner.name} keeps viewing the agent and its projects keep its databases. Unchecked, its projects lose this agent&apos;s databases and their policies.
                                </p>
                            </div>
                        </div>
                    )}
                    {currentOwner && movesToOrganization && (
                        <p className="text-sm text-muted-foreground">
                            {currentOwner.name} loses this agent: its projects lose its databases and their policies.
                        </p>
                    )}
                    {blockingOrganizations.length > 0 && (
                        <p role="alert" className="text-sm font-medium text-destructive">
                            Still linked to {blockingOrganizations.map((organization) => organization.name).join(", ")}: remove the other organizations from this agent first.
                        </p>
                    )}
                </div>
                <DialogFooter>
                    <Button
                        onClick={() => mutation.mutate()}
                        disabled={!selectedOwner || blockingOrganizations.length > 0 || mutation.isPending}
                    >
                        Change owner
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
