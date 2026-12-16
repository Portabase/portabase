export type Payload = {
  to: string;
  from?: string;
  subject: string;
  html: any;
};

export type Server = {
  host: string;
  port: number;
  user?: string | null;
  pass?: string | null;
  from: string;
  secure?: boolean;
  allowSelfSigned?: boolean;
};
