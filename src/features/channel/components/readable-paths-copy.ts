import {MIN_READABLE_PATHS_AGENT_VERSION} from "@/features/agents/utils/version";

export const READABLE_PATHS_LABEL = "Readable folder names";

export const READABLE_PATHS_DESCRIPTION = `New backups are stored under the project and database names instead of an opaque folder. Anyone who can list this storage sees these names. Existing backups stay where they are. Needs agent ${MIN_READABLE_PATHS_AGENT_VERSION} or later; older agents keep the opaque path.`;
