import { openGraphSettings } from "./graphSettings";

/** Shown under an empty list or path when some nodes and connections are hidden in the graph settings. */
export function LimitNote() {
  return (
    <p className="path-empty-detail">
      Some connections are filtered, which can limit results{" "}
      <button type="button" className="text-button" onClick={openGraphSettings}>
        Go to settings
      </button>
    </p>
  );
}
