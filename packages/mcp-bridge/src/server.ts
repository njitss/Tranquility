import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SpeechServicePort } from "./client.js";

const LanguageCodeSchema = z
  .string()
  .regex(/^[a-z]{2}$/, "language must be an ISO 639-1 code")
  .optional();

export const SpeakToolInputShape = {
  text: z.string().trim().min(1, "text cannot be empty"),
  voice_id: z.string().min(1).optional(),
  speed: z.number().min(0.25).max(4.0).optional(),
  language: LanguageCodeSchema,
  instruct: z.string().min(1).optional(),
  wait: z.boolean().optional(),
};

export const SpeakStreamingToolInputShape = {
  text: z.string().trim().min(1, "text cannot be empty"),
  session_id: z.string().min(1).optional(),
  voice_id: z.string().min(1).optional(),
  speed: z.number().min(0.25).max(4.0).optional(),
  language: LanguageCodeSchema,
  instruct: z.string().min(1).optional(),
};

export const ControlToolInputShape = {
  action: z.enum(["pause", "resume", "cancel", "skip_next"]),
  session_id: z.string().min(1).optional(),
};

export const ListVoicesToolInputShape = {
  engine_id: z.string().min(1).optional(),
};

function toToolError(err: unknown) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: err instanceof Error ? err.message : String(err),
      },
    ],
  };
}

export function createMcpBridgeServer(speechPort: SpeechServicePort): McpServer {
  const server = new McpServer({
    name: "tranquility-mcp",
    version: "0.1.0",
  });

  server.tool(
    "speak",
    "Speak text aloud through Tranquility Read-Aloud (interrupting any active playback). Returns immediately by default, or waits for completion when wait is true.",
    SpeakToolInputShape,
    async (args) => {
      try {
        const result = await speechPort.speak(
          {
            text: args.text,
            policy: "interrupt",
            voice_id: args.voice_id,
            speed: args.speed,
            language: args.language,
            instruct: args.instruct,
          },
          { wait: args.wait ?? false },
        );

        return {
          isError: result.status === "error",
          content: [
            {
              type: "text",
              text: JSON.stringify(result),
            },
          ],
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  server.tool(
    "speak_streaming",
    "Stream text chunks into Tranquility Read-Aloud. Omit session_id to start a new session (interrupt), or pass session_id to append into the active session.",
    SpeakStreamingToolInputShape,
    async (args) => {
      try {
        const result = await speechPort.speakStreaming({
          text: args.text,
          session_id: args.session_id,
          voice_id: args.voice_id,
          speed: args.speed,
          language: args.language,
          instruct: args.instruct,
        });

        return {
          isError: result.status === "error",
          content: [
            {
              type: "text",
              text: JSON.stringify(result),
            },
          ],
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  server.tool(
    "control",
    "Control active Tranquility Read-Aloud playback (pause, resume, cancel, or skip_next).",
    ControlToolInputShape,
    async (args) => {
      try {
        const result = await speechPort.control({
          action: args.action,
          session_id: args.session_id,
        });

        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(result),
            },
          ],
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  server.tool(
    "list_voices",
    "List the active Speech Engine, loaded Model, and available Voices with supported languages in Tranquility.",
    ListVoicesToolInputShape,
    async (args) => {
      try {
        const result = await speechPort.listVoices({
          engine_id: args.engine_id,
        });

        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(result),
            },
          ],
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  return server;
}
