import {Info} from "lucide-react";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {READABLE_PATHS_DESCRIPTION, READABLE_PATHS_LABEL} from "@/features/channel/components/readable-paths-copy";

export const ReadablePathsLabelContent = () => (
    <>
        {READABLE_PATHS_LABEL}
        <Tooltip>
            <TooltipTrigger asChild>
                <button
                    type="button"
                    aria-label="What readable folder names do"
                    className="text-muted-foreground hover:text-foreground focus-visible:outline-none"
                >
                    <Info className="h-3.5 w-3.5"/>
                </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-w-xs space-y-1.5 text-xs text-left">
                <p>{READABLE_PATHS_DESCRIPTION}</p>
            </TooltipContent>
        </Tooltip>
    </>
);
