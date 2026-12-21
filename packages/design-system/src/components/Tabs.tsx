import {
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  createContext,
  useContext,
  useId,
  useRef,
  useState,
} from "react";
import { cn } from "../utils/cn.js";
import { findRovingIndex, keyToRovingStep } from "../utils/roving.js";

interface TabsContextValue {
  activeValue: string;
  selectValue: (value: string) => void;
  orientation: "horizontal" | "vertical";
  baseId: string;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext(componentName: string): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) {
    throw new Error(`${componentName} must be rendered inside <Tabs>.`);
  }
  return ctx;
}

export interface TabsProps extends HTMLAttributes<HTMLDivElement> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  orientation?: "horizontal" | "vertical";
  children: ReactNode;
}

/**
 * Accessible tabbed navigation root supporting controlled and uncontrolled selection.
 */
export function Tabs({
  value,
  defaultValue = "",
  onValueChange,
  orientation = "horizontal",
  className,
  children,
  ...props
}: TabsProps) {
  const [internalValue, setInternalValue] = useState(defaultValue);
  const baseId = useId();
  const isControlled = value !== undefined;
  const activeValue = isControlled ? value : internalValue;

  const selectValue = (nextValue: string) => {
    if (!isControlled) {
      setInternalValue(nextValue);
    }
    onValueChange?.(nextValue);
  };

  return (
    <TabsContext.Provider value={{ activeValue, selectValue, orientation, baseId }}>
      <div className={cn("flex flex-col gap-gutter-md", className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export interface TabListProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/**
 * Tab bar container implementing WAI-ARIA tablist keyboard navigation.
 */
export function TabList({ className, children, onKeyDown, ...props }: TabListProps) {
  const { orientation } = useTabsContext("TabList");
  const listRef = useRef<HTMLDivElement | null>(null);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) {
      return;
    }

    const step = keyToRovingStep(event, orientation);
    if (step === null || !listRef.current) {
      return;
    }

    const tabs = Array.from(listRef.current.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const currentIndex = tabs.indexOf(event.target as HTMLButtonElement);
    if (currentIndex === -1) {
      return;
    }

    const targetIndex = findRovingIndex(
      tabs.length,
      currentIndex,
      step,
      (idx) => !tabs[idx]?.disabled,
    );
    const targetTab = targetIndex !== -1 ? tabs[targetIndex] : undefined;
    if (targetTab) {
      event.preventDefault();
      targetTab.click();
      targetTab.focus();
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-orientation={orientation}
      onKeyDown={handleKeyDown}
      className={cn(
        "inline-flex items-center gap-gutter-xs rounded-full bg-surface-container-high p-1 border border-outline-variant",
        orientation === "vertical" && "flex-col items-stretch rounded-default",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface TabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "value"> {
  value: string;
  children: ReactNode;
}

/**
 * Individual selectable tab trigger inside a TabList.
 */
export function Tab({ value, disabled = false, className, children, onClick, ...props }: TabProps) {
  const { activeValue, selectValue, baseId } = useTabsContext("Tab");
  const isSelected = activeValue === value;

  return (
    <button
      id={`${baseId}-tab-${value}`}
      type="button"
      role="tab"
      aria-selected={isSelected}
      aria-controls={`${baseId}-panel-${value}`}
      disabled={disabled}
      tabIndex={isSelected ? 0 : -1}
      onClick={(event) => {
        if (!disabled) {
          selectValue(value);
        }
        onClick?.(event);
      }}
      className={cn(
        "inline-flex items-center justify-center gap-gutter-xs rounded-full px-gutter-md py-1.5 font-label text-label-md select-none",
        "transition-[background-color,color,box-shadow,transform] duration-state-change ease-state-change",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        "disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer",
        isSelected
          ? "bg-surface-bright text-on-surface shadow-control"
          : "text-on-surface-variant hover:text-on-surface",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
  keepMounted?: boolean;
  children: ReactNode;
}

/**
 * Panel region associated with a matching Tab value.
 */
export function TabPanel({
  value,
  keepMounted = false,
  className,
  children,
  ...props
}: TabPanelProps) {
  const { activeValue, baseId } = useTabsContext("TabPanel");
  const isSelected = activeValue === value;

  if (!isSelected && !keepMounted) {
    return null;
  }

  return (
    <div
      id={`${baseId}-panel-${value}`}
      role="tabpanel"
      aria-labelledby={`${baseId}-tab-${value}`}
      hidden={!isSelected}
      className={cn("focus-visible:outline-2 focus-visible:outline-primary", className)}
      {...props}
    >
      {children}
    </div>
  );
}
