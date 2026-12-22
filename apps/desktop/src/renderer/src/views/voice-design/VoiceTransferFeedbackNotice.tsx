import { Text } from "@tranquility/design-system";

export interface VoiceTransferFeedback {
  readonly tone: "status" | "error";
  readonly messages: readonly string[];
}

export interface VoiceTransferFeedbackNoticeProps {
  feedback: VoiceTransferFeedback | null;
  className?: string;
}

export function VoiceTransferFeedbackNotice({
  feedback,
  className,
}: VoiceTransferFeedbackNoticeProps) {
  if (!feedback || feedback.messages.length === 0) {
    return null;
  }
  return (
    <div
      role={feedback.tone === "error" ? "alert" : "status"}
      className={className ?? "flex flex-col gap-1"}
    >
      {feedback.messages.map((message, index) => (
        <Text
          key={`${index}-${message}`}
          variant="ui-sm"
          tone={feedback.tone === "error" ? "error" : "muted"}
        >
          {message}
        </Text>
      ))}
    </div>
  );
}
