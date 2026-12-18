import { z } from "zod";

export const McpServerStatusSchema = z.object({
  status: z.enum(["stopped", "starting", "running", "error"]),
  url: z.string().nullable(),
  token: z.string().nullable(),
  error: z.string().nullable(),
});
export type McpServerStatus = z.infer<typeof McpServerStatusSchema>;

export const STOPPED_MCP_SERVER_STATUS: McpServerStatus = {
  status: "stopped",
  url: null,
  token: null,
  error: null,
};
