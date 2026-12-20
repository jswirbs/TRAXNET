import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SearchHit } from "../../shared/types";
import { nextSearchIndex } from "./searchActive";
import { Thumb } from "./ui";

export function hitKey(hit: SearchHit): string {
  return `${hit.type}:${hit.id}`;
}

export function useSearchActive(hits: SearchHit[]) {
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const hitsRef = useRef(hits);
  hitsRef.current = hits;
  const key = hits.map(hitKey).join("|");
  useEffect(() => {
    activeRef.current = 0;
    setActive(0);
  }, [key]);
  const index = hits.length === 0 ? 0 : Math.min(active, hits.length - 1);
  activeRef.current = index;

  function choose(next: number) {
    const count = hitsRef.current.length;
    const clamped = count === 0 ? 0 : Math.min(Math.max(next, 0), count - 1);
    activeRef.current = clamped;
    setActive(clamped);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>, pick: (hit: SearchHit) => void) {
    const list = hitsRef.current;
    if (list.length === 0) return false;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      choose(nextSearchIndex(activeRef.current, 1, list.length));
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      choose(nextSearchIndex(activeRef.current, -1, list.length));
      return true;
    }
    if (event.key === "Enter") {
      const hit = list[activeRef.current] ?? list[0];
      if (!hit) return false;
      event.preventDefault();
      pick(hit);
      return true;
    }
    return false;
  }

  return { active: index, setActive: choose, onKeyDown };
}

export function SearchSuggest({
  hits,
  onPick,
  active,
  onActive,
}: {
  hits: SearchHit[];
  onPick: (hit: SearchHit) => void;
  active: number;
  onActive: (index: number) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const option = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    option?.scrollIntoView({ block: "nearest" });
  }, [active, hits]);

  if (hits.length === 0) {
    return (
      <div className="search-suggest search-suggest-empty" role="status">
        No results found
      </div>
    );
  }
  return (
    <ul className="search-suggest" role="listbox" ref={listRef}>
      {hits.map((hit, index) => (
        <li
          key={hitKey(hit)}
          className={index === active ? "active" : undefined}
          onPointerEnter={() => onActive(index)}
        >
          <button
            type="button"
            role="option"
            aria-selected={index === active}
            data-index={index}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(hit);
            }}
          >
            <Thumb url={hit.thumbUrl} name={hit.name} type={hit.type} />
            <span>
              <strong>
                <span className="row-name">{hit.name}</span>
              </strong>
              <small>
                {hit.type}
                {hit.disambiguator ? ` · ${hit.disambiguator}` : ""}
              </small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
