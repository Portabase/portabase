"use client";

import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage, useZodForm } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Form } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ProjectSchema, ProjectSlugSchema, ProjectType } from "@/features/projects/schemas/projects.schema";
import { checkProjectSlugAction, createProjectAction, updateProjectAction } from "@/features/projects/actions/projects.action";
import { useRouter } from "next/navigation";
import { MultiSelect } from "@/components/common/multi-select";
import { toast } from "sonner";
import {DatabaseWith} from "@/db/schema/07_database";
import {Organization} from "@/db/schema/03_organization";
import {useReportFormDirty} from "@/hooks/use-report-form-dirty";
import { Switch } from "@/components/ui/switch";
import type { EncryptionLevel } from "@/features/database/utils/policy-resolution";

import {useEffect, useState} from "react";
import {slugify} from "@/utils/slugify";

export type projectFormProps = {
    defaultValues?: ProjectType;
    databases: DatabaseWith[];
    organization: Organization;
    projectId?: string;
    onSuccess?: (data: any) => void;
    onDirtyChange?: (dirty: boolean) => void;
    encryptionEnforcedBy: EncryptionLevel | null;
};


export const ProjectForm = (props: projectFormProps) => {
    const router = useRouter();
    const queryClient = useQueryClient();
    const isCreate = !Boolean(props.defaultValues);
    const formatDatabasesList = (databases: DatabaseWith[]) => {
        return databases.map((database) => ({
            value: database.id,
            label: `${database.name} | ${database.agent?.name}`,
        }));
    };

    const formatDefaultDatabases = (databases: string[]): string[] => {
        return databases;
    };

    const formattedDefaultValues = {
        ...props.defaultValues,
        slug: props.defaultValues?.slug ?? "",
        name: props.defaultValues?.name ?? "",
        databases: !isCreate ? formatDefaultDatabases(props.defaultValues?.databases ?? []) : [],
        encryption: props.defaultValues?.encryption ?? false,
    };

    const form = useZodForm({
        schema: ProjectSchema,
        defaultValues: formattedDefaultValues,
    });
    useReportFormDirty(form, props.onDirtyChange);

    const [slugMode, setSlugMode] = useState<"suggest" | "custom" | "keep">("suggest");
    const [availability, setAvailability] = useState<{slug: string; conflict: string | null}>();
    const slug = form.watch("slug") ?? "";
    const currentSlug = props.defaultValues?.slug;
    const validSlug = ProjectSlugSchema.safeParse(slug).success;
    const needsCheck = validSlug && slug !== currentSlug;
    const orgId = props.organization.id;

    useEffect(() => {
        if (!needsCheck) return;
        let active = true;
        const timer = setTimeout(async () => {
            let conflict = null;
            try {
                const result = await checkProjectSlugAction({organizationId: orgId, slug});
                conflict = result?.data?.conflict ?? null;
            } catch {
                // A failed preflight must not prevent a save. The server checks uniqueness.
            } finally {
                if (active) setAvailability({slug, conflict});
            }
        }, 250);
        return () => { active = false; clearTimeout(timer); };
    }, [orgId, slug, needsCheck]);

    const checkingSlug = needsCheck && availability?.slug !== slug;
    const slugConflict = needsCheck && availability?.slug === slug ? availability.conflict : null;
    function setSlug(value: string) {
        form.clearErrors("slug");
        form.setValue("slug", value, {shouldDirty: true, shouldValidate: true});
    }

    const mutation = useMutation({
        mutationFn: async (values: ProjectType) => {
            if (!isCreate && !props.projectId) {
                throw new Error("Project ID is required for updates");
            }
            const project = isCreate
                ? await createProjectAction({
                      data: values,
                      organizationId: props.organization.id,
                  })
                : await updateProjectAction({
                      data: values,
                      organizationId: props.organization.id,
                      projectId: props.projectId!,
                  });

            if (project && project.data) {
                if (project.data.success) {
                    project.data.actionSuccess && toast.success(project.data.actionSuccess.message);
                    
                    if (!isCreate && values.databases) {
                        values.databases.forEach(dbId => {
                            queryClient.invalidateQueries({ queryKey: ["database-data", dbId] });
                        });
                    }

                    if (props.onSuccess) {
                        props.onSuccess(project.data.value);
                    } else {
                        router.push(`/dashboard/projects/${project.data.value!.id}`);
                    }
                } else {
                    if (project.data.actionError?.status === 409 && values.slug) {
                        setAvailability({slug: values.slug, conflict: "This slug is already in use."});
                    }
                    project.data.actionError && toast.error(project.data.actionError.message || "Unknown error occurred.");
                }
            } else {
                toast.error("Failed to process request. No response received.");
            }
        },
    });

    return (
                <Form
                    form={form}
                    className="flex flex-col gap-4"
                    onSubmit={async (values) => {
                        if (!checkingSlug && !slugConflict) await mutation.mutateAsync(values);
                    }}
                >

                    <FormField
                        control={form.control}
                        name="name"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Name</FormLabel>
                                <FormControl>
                                    <Input placeholder="Project 1" {...field} value={field.value ?? ""} onChange={event => {
                                        field.onChange(event);
                                        if (slugMode === "suggest") setSlug(slugify(event.target.value));
                                    }} />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                    <FormField
                        control={form.control}
                        name="slug"
                        render={({field}) => (
                            <FormItem>
                                <div className="flex items-center justify-between gap-2">
                                    <FormLabel>Project slug</FormLabel>
                                    {slugMode === "custom" && (
                                        <button type="button" className="text-xs text-primary underline" onClick={() => {
                                            setSlugMode("suggest");
                                            setSlug(slugify(form.getValues("name")));
                                        }}>Use name suggestion</button>
                                    )}
                                </div>
                                <FormControl>
                                    <Input {...field} value={slug} readOnly={slugMode === "keep"} autoComplete="off"
                                        spellCheck={false} onChange={event => {
                                            setSlugMode("custom");
                                            setSlug(event.target.value);
                                        }} />
                                </FormControl>
                                <FormDescription>
                                    Folder for future manual imports. Existing imports keep their saved paths.
                                </FormDescription>
                                <FormMessage />
                                {slugConflict && <p role="alert" className="text-sm font-medium text-destructive">{slugConflict}</p>}
                                {!isCreate && (
                                    <label className="flex items-center gap-2 text-sm">
                                        <input type="checkbox" className="accent-primary" checked={slugMode === "keep"}
                                            onChange={event => {
                                                setSlugMode(event.target.checked ? "keep" : "suggest");
                                                setSlug(event.target.checked ? currentSlug ?? "" : slugify(form.getValues("name")));
                                            }} />
                                        Keep current slug
                                    </label>
                                )}
                            </FormItem>
                        )}
                    />
                    <FormField
                        control={form.control}
                        name="databases"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Databases</FormLabel>
                                <FormControl>
                                    <MultiSelect
                                        options={formatDatabasesList(props.databases)}
                                        onValueChange={field.onChange}
                                        defaultValue={field.value ?? []}
                                        placeholder="Select databases"
                                        variant="inverted"
                                        animation={2}
                                        modalPopover={true}
                                    />
                                </FormControl>
                                <FormDescription>Select databases you want to add to this project</FormDescription>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                    <FormField
                        control={form.control}
                        name="encryption"
                        render={({ field }) => (
                            <FormItem>
                                <div className="flex items-center gap-2">
                                    <FormLabel>Encrypt backups</FormLabel>
                                    <FormControl>
                                        <Switch
                                            checked={field.value || props.encryptionEnforcedBy !== null}
                                            disabled={props.encryptionEnforcedBy !== null}
                                            onCheckedChange={field.onChange}
                                        />
                                    </FormControl>
                                </div>
                                <FormDescription>
                                    {props.encryptionEnforcedBy
                                        ? `Enforced by ${props.encryptionEnforcedBy}`
                                        : "Applies to every database in this project"}
                                </FormDescription>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                    <div className="flex justify-end">
                        <Button type="submit" disabled={!validSlug || checkingSlug || Boolean(slugConflict)}>
                            {isCreate ? "Create" : "Update"}
                        </Button>
                    </div>
                </Form>
    );
};
