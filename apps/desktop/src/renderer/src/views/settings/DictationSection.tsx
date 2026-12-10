import {
  Badge,
  Button,
  Card,
  CollapsibleSection,
  Field,
  FieldLabel,
  Input,
  SegmentedControl,
  Select,
  Text,
} from "@tranquility/design-system";
import type {
  ActiveSlotStatus,
  AppSettings,
  DictationMode,
  JsonSchemaProperty,
  ModelLifecycleState,
  PartialAppSettings,
  ProviderDescriptor,
} from "@tranquility/shared";
import { SchemaConfigFields } from "./SchemaConfigFields.js";
import { shouldShowRow } from "./search.js";
import { modelStateTone } from "./status.js";

export interface DictationSectionProps {
  settings: AppSettings;
  providers: readonly ProviderDescriptor[];
  activeSlot: ActiveSlotStatus | null;
  mockMode: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  modelBusy: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onLoadModel: () => void;
  onUnloadModel: () => void;
}

const ACTIVATION_OPTIONS: ReadonlyArray<{ value: DictationMode; label: string }> = [
  { value: "hold", label: "Hold to talk" },
  { value: "toggle", label: "Toggle" },
];

/**
 * Collapsible Dictation (STT) configuration, model lifecycle, and dynamic provider schema section.
 */
export function DictationSection({
  settings,
  providers,
  activeSlot,
  mockMode,
  open,
  onOpenChange,
  searchQuery,
  sectionMatches,
  modelBusy,
  onUpdateSettings,
  onLoadModel,
  onUnloadModel,
}: DictationSectionProps) {
  const selectedProvider = providers.find((p) => p.id === settings.stt.providerId);
  const models = selectedProvider?.models ?? [];
  const selectedModel = models.find((m) => m.id === settings.stt.modelId);

  const languages = selectedModel?.supported_languages.length
    ? selectedModel.supported_languages
    : selectedProvider?.supported_languages.length
      ? selectedProvider.supported_languages
      : [settings.stt.language];

  const slotState: ModelLifecycleState =
    activeSlot &&
    activeSlot.provider_id === settings.stt.providerId &&
    activeSlot.model_id === settings.stt.modelId
      ? activeSlot.state
      : (selectedModel?.state ?? "unloaded");

  const mergedProperties: Record<string, JsonSchemaProperty> = Object.fromEntries(
    Object.entries({
      ...(selectedProvider?.settings_schema.properties ?? {}),
      ...(selectedModel?.settings_schema.properties ?? {}),
    }).filter(([key]) => mockMode || key !== "mock_transcript"),
  );

  const providerConfig = settings.stt.providerConfig[settings.stt.providerId] ?? {};
  const showFallbackMockTranscript = mockMode && !("mock_transcript" in mergedProperties);

  const handleSchemaChange = (key: string, value: unknown) => {
    void onUpdateSettings({
      stt: {
        providerConfig: {
          ...settings.stt.providerConfig,
          [settings.stt.providerId]: {
            ...providerConfig,
            [key]: value,
          },
        },
      },
    });
  };

  return (
    <Card>
      <CollapsibleSection
        title="Dictation (Speech-to-Text)"
        open={open}
        onOpenChange={onOpenChange}
        trailing={
          <Badge variant="status" tone={modelStateTone(slotState)}>
            {slotState}
          </Badge>
        }
      >
        <div className="flex flex-col gap-gutter-md pt-gutter-xs">
          {shouldShowRow(searchQuery, sectionMatches, "Load STT Model", "Unload") && (
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <Text variant="ui-md" tone="muted">
                {selectedProvider?.description ?? "Select an STT provider and load a model."}
              </Text>
              <div className="flex items-center gap-gutter-sm">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={modelBusy || slotState === "loading" || slotState === "downloading"}
                  onClick={onLoadModel}
                >
                  Load STT Model
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={modelBusy || slotState === "unloaded"}
                  onClick={onUnloadModel}
                >
                  Unload
                </Button>
              </div>
            </div>
          )}

          {activeSlot?.error_message ? (
            <Text variant="ui-md" className="text-status-err">
              {activeSlot.error_message}
            </Text>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            {shouldShowRow(searchQuery, sectionMatches, "Provider") && (
              <Field>
                <FieldLabel htmlFor="stt-provider">Provider</FieldLabel>
                <Select
                  id="stt-provider"
                  value={settings.stt.providerId}
                  onChange={(e) => {
                    const nextProviderId = e.target.value;
                    const nextProvider = providers.find((p) => p.id === nextProviderId);
                    const nextModel = nextProvider?.models[0];
                    const supportedLangs =
                      nextModel?.supported_languages ?? nextProvider?.supported_languages ?? [];
                    const nextLanguage = supportedLangs.includes(settings.stt.language)
                      ? settings.stt.language
                      : (supportedLangs[0] ?? settings.stt.language);
                    void onUpdateSettings({
                      stt: {
                        providerId: nextProviderId,
                        ...(nextModel ? { modelId: nextModel.id } : {}),
                        language: nextLanguage,
                      },
                    });
                  }}
                >
                  {providers.length > 0 ? (
                    providers.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.name}
                      </option>
                    ))
                  ) : (
                    <option value={settings.stt.providerId}>{settings.stt.providerId}</option>
                  )}
                </Select>
              </Field>
            )}

            {shouldShowRow(searchQuery, sectionMatches, "Model") && (
              <Field>
                <FieldLabel htmlFor="stt-model">Model</FieldLabel>
                <Select
                  id="stt-model"
                  value={settings.stt.modelId}
                  onChange={(e) => void onUpdateSettings({ stt: { modelId: e.target.value } })}
                >
                  {models.length > 0 ? (
                    models.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.name}
                      </option>
                    ))
                  ) : (
                    <option value={settings.stt.modelId}>{settings.stt.modelId}</option>
                  )}
                </Select>
              </Field>
            )}

            {shouldShowRow(searchQuery, sectionMatches, "Language") && (
              <Field>
                <FieldLabel htmlFor="stt-language">Language</FieldLabel>
                <Select
                  id="stt-language"
                  value={settings.stt.language}
                  onChange={(e) => void onUpdateSettings({ stt: { language: e.target.value } })}
                >
                  {languages.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>

          {shouldShowRow(
            searchQuery,
            sectionMatches,
            "Activation Mode",
            "Hold to talk",
            "Toggle",
          ) && (
            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <Text as="span" variant="label-md" tone="muted">
                Activation Mode
              </Text>
              <SegmentedControl
                label="Activation Mode"
                options={ACTIVATION_OPTIONS}
                value={settings.stt.activationMode}
                onChange={(activationMode) => void onUpdateSettings({ stt: { activationMode } })}
              />
            </div>
          )}

          <SchemaConfigFields
            idPrefix="stt-schema"
            properties={mergedProperties}
            values={providerConfig}
            searchQuery={searchQuery}
            sectionMatches={sectionMatches}
            onChange={handleSchemaChange}
          />

          {showFallbackMockTranscript &&
          shouldShowRow(
            searchQuery,
            sectionMatches,
            "Mock Transcript Override",
            "mock_transcript",
          ) ? (
            <Field>
              <FieldLabel htmlFor="stt-mock-transcript">Mock Transcript Override</FieldLabel>
              <Input
                id="stt-mock-transcript"
                value={
                  typeof providerConfig.mock_transcript === "string"
                    ? providerConfig.mock_transcript
                    : ""
                }
                placeholder="Hello from Tranquility."
                onChange={(e) => handleSchemaChange("mock_transcript", e.target.value)}
              />
            </Field>
          ) : null}
        </div>
      </CollapsibleSection>
    </Card>
  );
}
