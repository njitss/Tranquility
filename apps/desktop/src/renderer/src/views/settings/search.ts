import type { ModelDescriptor, ProviderDescriptor } from "@tranquility/shared";

/**
 * Case-insensitive substring matcher for Settings section and row search filtering.
 */
export function matchesSearch(query: string, ...terms: Array<string | null | undefined>): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return terms.some((term) => term?.toLowerCase().includes(normalized));
}

export function shouldShowRow(
  query: string,
  sectionMatches: boolean,
  ...rowTerms: Array<string | null | undefined>
): boolean {
  if (!query.trim()) {
    return true;
  }
  return sectionMatches || matchesSearch(query, ...rowTerms);
}

export function collectSchemaSearchTerms(
  provider?: ProviderDescriptor,
  model?: ModelDescriptor,
): string[] {
  return [
    ...Object.values(provider?.settings_schema.properties ?? {}).flatMap((prop) => [
      prop.title,
      prop.description ?? "",
    ]),
    ...Object.values(model?.settings_schema.properties ?? {}).flatMap((prop) => [
      prop.title,
      prop.description ?? "",
    ]),
  ];
}
