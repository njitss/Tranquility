import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SpeechServicePort } from "./client.js";

export const SpeakToolInputShape = {
  text: z.string().trim().min(1, "text cannot be empty"),
  voice_id: z.string().min(1).optional(),
  speed: z.number().min(0.25).max(4.0).optional(),
  pitch: z.number().min(0.5).max(2.0).optional(),
  volume: z.number().min(0.0).max(1.5).optional(),
};

export const SpeakStreamingToolInputShape = {
  segments: z.array(z.string().trim().min(1)).min(1, "At least one non-empty segment is required"),
  voice_id: z.string().min(1).optional(),
  speed: z.number().min(0.25).max(4.0).optional(),
  pitch: z.number().min(0.5).max(2.0).optional(),
  volume: z.number().min(0.0).max(1.5).optional(),
};

export function createMcpBridgeServer(speechPort: SpeechServicePort): McpServer {
  const server = new McpServer({
    name: "tranquility-mcp-bridge",
    version: "0.1.0",
  });

  server.tool(
    "speak",
    "Speak text aloud through the local Tranquility TTS queue and wait for playback completion.",
    SpeakToolInputShape,
    async (args) => {
      const result = await speechPort.speak({
        text: args.text,
        voice_id: args.voice_id,
        speed: args.speed,
        pitch: args.pitch,
        volume: args.volume,
      });

      const isError = result.status === "error";
      return {
        isError,
        content: [
          {
            type: "text",
            text: JSON.stringify(result),
          },
        ],
      };
    },
  );

  server.tool(
    "speak_streaming",
    "Speak an ordered stream of text segments sequentially through Tranquility TTS.",
    SpeakStreamingToolInputShape,
    async (args) => {
      const results = await speechPort.speakStreaming(args.segments, {
        voice_id: args.voice_id,
        speed: args.speed,
        pitch: args.pitch,
        volume: args.volume,
      });

      const isError = results.some((item) => item.status === "error");
      return {
        isError,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              total_segments: results.length,
              results,
            }),
          },
        ],
      };
    },
  );

  return server;
}
