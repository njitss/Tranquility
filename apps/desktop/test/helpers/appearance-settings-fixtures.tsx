import { fireEvent, screen } from "@testing-library/react";
import { expandAppAppearance, selectAppearance } from "./settings-appearance-fixtures.js";

export {
  applySettingsPatch,
  createTheme as createCustomTheme,
  expandAppAppearance,
  renderSettings,
  selectAppearance,
} from "./settings-appearance-fixtures.js";

export function openThemeModal(name = "Edit App Theme") {
  selectAppearance();
  expandAppAppearance();
  const brush = screen.getByRole("button", { name });
  fireEvent.click(brush);
  return screen.getByRole("dialog", { name: "Edit Theme" });
}
