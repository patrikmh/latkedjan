import { useEffect, useState, type ReactNode } from "react";
import { KeyLabel, type KeyIconName } from "./ui.tsx";

/**
 * A button that needs a second tap within a few seconds. Used for actions that
 * end the trip, so a bump in the road does not end the game.
 */
export function ConfirmButton({
  children,
  confirmLabel,
  onConfirm,
  className = "",
  icon,
}: {
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  className?: string;
  /** Print the label like a selector key, with this icon in front. */
  icon?: KeyIconName;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(false), 3500);
    return () => window.clearTimeout(id);
  }, [armed]);
  return (
    <button
      type="button"
      className={`${className} confirm-button ${armed ? "armed" : ""}`.trim()}
      aria-live="polite"
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
    >
      {icon ? (
        <KeyLabel text={armed ? confirmLabel : String(children)} icon={armed ? undefined : icon} />
      ) : (
        <span className="key-label">{armed ? confirmLabel : children}</span>
      )}
    </button>
  );
}
