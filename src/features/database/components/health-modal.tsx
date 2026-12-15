"use client"

import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {HeartPulse} from "lucide-react";
import {
    Sheet,
    SheetContent,
    SheetTitle,
    SheetTrigger
} from "@/components/ui/sheet";
import {HealthCheckGraph} from "@/features/database/components/health-grid";
import {getDatabaseHealthAction} from "@/features/database/actions/database-health.action";

type HealthModalProps = {
    databaseId: string
}

export const HealthModal = ({databaseId}: HealthModalProps) => {
    const [open, setOpen] = useState(false);
    const {data: healthPoints} = useQuery({
        queryKey: ["database-health", databaseId],
        queryFn: async () => (await getDatabaseHealthAction({databaseId}))?.data ?? [],
        enabled: open,
        staleTime: 60_000,
    });

    return (
        <Sheet open={open} onOpenChange={setOpen}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <SheetTrigger asChild>
                        <Button variant="outline" aria-label="Database health" onClick={() => setOpen(true)}>
                            <HeartPulse/>
                        </Button>
                    </SheetTrigger>
                </TooltipTrigger>
                <TooltipContent>Database health</TooltipContent>
            </Tooltip>
            <SheetContent side="bottom">
                <div className="flex  pl-5 pt-4">
                    <SheetTitle>
                        Database Health Status
                    </SheetTitle>
                </div>
                <div className="px-4 pb-5">
                    <HealthCheckGraph logs={healthPoints ?? []} />
                </div>
            </SheetContent>
        </Sheet>
    )
}
