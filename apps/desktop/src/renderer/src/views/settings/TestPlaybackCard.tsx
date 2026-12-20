import { Button, Icon, Input, Play, Square, Volume2 } from "@tranquility/design-system";

export interface TestPlaybackCardProps {
  testText: string;
  hasBridge: boolean;
  playbackBusy: boolean;
  isPlayingOrPaused: boolean;
  onTestTextChange: (value: string) => void;
  onSpeak: (text: string) => void;
  onStop: () => void;
}

export function TestPlaybackCard({
  testText,
  hasBridge,
  playbackBusy,
  isPlayingOrPaused,
  onTestTextChange,
  onSpeak,
  onStop,
}: TestPlaybackCardProps) {
  return (
    <div
      data-testid="test-playback-card"
      className="flex flex-col gap-2 border-t border-outline-variant/60 pt-2.5"
    >
      <label
        htmlFor="tts-test-text"
        className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface"
      >
        <Icon icon={Volume2} size="xs" className="text-on-surface-variant" />
        <span>Test Playback</span>
      </label>

      <div className="rounded-default border border-outline-variant bg-transparent px-2.5 py-1 flex items-center gap-2">
        <Input
          id="tts-test-text"
          value={testText}
          onChange={(event) => onTestTextChange(event.target.value)}
          placeholder="Enter sample text to test playback…"
          className="flex-1 min-w-0 border-0 bg-transparent px-0 py-1 text-on-surface-variant focus:text-on-surface focus-visible:outline-none"
        />
        <span className="w-px h-4 bg-outline-variant shrink-0" aria-hidden="true" />
        <div className="flex items-center gap-0.5 shrink-0">
          <Button
            variant="utility"
            size="sm"
            aria-label="Play"
            title="Play"
            className="px-1.5 py-1 text-primary hover:text-primary"
            disabled={!hasBridge || playbackBusy || !testText.trim()}
            onClick={() => onSpeak(testText.trim())}
          >
            <Icon icon={Play} size="xs" />
          </Button>
          <Button
            variant="utility"
            size="sm"
            aria-label="Stop"
            title="Stop"
            className="px-1.5 py-1"
            disabled={!hasBridge || playbackBusy || !isPlayingOrPaused}
            onClick={onStop}
          >
            <Icon icon={Square} size="xs" />
          </Button>
        </div>
      </div>
    </div>
  );
}
