import {FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage} from "@/components/ui/form";
import {Input} from "@/components/ui/input";
import {UseFormReturn} from "react-hook-form";
import {Separator} from "@/components/ui/separator";
import {PasswordInput} from "@/components/ui/password-input";
import {Switch} from "@/components/ui/switch";


type NotifierSmtpFormProps = {
    form: UseFormReturn<any, any, any>
}


export const NotifierSmtpForm = ({form}: NotifierSmtpFormProps) => {
    return (
        <>
            <Separator className="my-1"/>
            <FormField
                control={form.control}
                name="config.host"
                render={({field}) => (
                    <FormItem>
                        <FormLabel>SMTP Host *</FormLabel>
                        <FormControl>
                            <Input placeholder="e.g. smtp.example.com" {...field} value={field.value ?? ""}/>
                        </FormControl>
                        <FormMessage/>
                    </FormItem>
                )}
            />
            <FormField
                control={form.control}
                name="config.port"
                render={({field}) => (
                    <FormItem>
                        <FormLabel>SMTP Port *</FormLabel>
                        <FormControl>
                            <Input placeholder="e.g. 587" type="number" {...field} value={field.value ?? ""}/>
                        </FormControl>
                        <FormMessage/>
                    </FormItem>
                )}
            />
            <FormField
                control={form.control}
                name="config.user"
                render={({field}) => (
                    <FormItem>
                        <FormLabel>Username</FormLabel>
                        <FormControl>
                            <Input placeholder="e.g. noreply@example.com" {...field} value={field.value ?? ""}/>
                        </FormControl>
                        <FormMessage/>
                    </FormItem>
                )}
            />
            <FormField
                control={form.control}
                name="config.password"
                render={({field}) => (
                    <FormItem>
                        <FormLabel>Password</FormLabel>
                        <FormControl>
                            <PasswordInput
                                {...field}
                                value={field.value ?? ""}
                            />
                        </FormControl>
                        <FormDescription>Leave username and password empty if the server does not require authentication.</FormDescription>
                        <FormMessage/>
                    </FormItem>
                )}
            />

            <FormField
                control={form.control}
                name="config.allowSelfSigned"
                render={({field}) => (
                    <FormItem>
                        <div className="flex items-center gap-2">
                            <FormLabel>Allow self-signed certificate</FormLabel>
                            <FormControl>
                                <Switch checked={field.value ?? false} onCheckedChange={field.onChange}/>
                            </FormControl>
                        </div>
                        <FormDescription>Only for an internal relay you trust: the server certificate is not verified.</FormDescription>
                        <FormMessage/>
                    </FormItem>
                )}
            />

            <FormField
                control={form.control}
                name="config.from"
                render={({field}) => (
                    <FormItem>
                        <FormLabel>From Email *</FormLabel>
                        <FormControl>
                            <Input placeholder={`e.g. "Portabase" <noreply@example.com>`} {...field}
                                   value={field.value ?? ""}/>
                        </FormControl>
                        <FormMessage/>
                    </FormItem>
                )}
            />

            <FormField
                control={form.control}
                name="config.to"
                render={({field}) => (
                    <FormItem>
                        <FormLabel>To Email *</FormLabel>
                        <FormControl>
                            <Input placeholder={"e.g. alerts@example.com, team@example.com"} {...field}
                                   value={field.value ?? ""}/>
                        </FormControl>
                        <FormMessage/>
                    </FormItem>
                )}
            />

        </>
    )
}
