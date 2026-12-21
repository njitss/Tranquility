import { Text } from "@tranquility/design-system";

/**
 * Editorial Home masthead pairing the serif Tranquility title with the space prompt.
 */
export function HomeHeader() {
  return (
    <header className="flex flex-col items-center gap-(--tq-layout-home-header-gap) text-center">
      <Text as="h1" id="home-title" variant="display-lg" className="tq-home-title text-balance">
        Tranquility
      </Text>
      <Text as="p" variant="ui-md" tone="muted" className="tq-home-subtitle">
        Select a space to begin
      </Text>
    </header>
  );
}
