import { useEffect, useId, useRef, useState } from "react";
import { searchPlaces } from "../lib/api";
import type { Place } from "../lib/types";

interface Props {
  label: string;
  value: Place | null;
  onChange: (p: Place | null) => void;
}

/** Text field with debounced place autocomplete (Photon via /api/geocode). */
export function PlaceInput({ label, value, onChange }: Props) {
  const [text, setText] = useState(value?.label ?? "");
  const [options, setOptions] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const listId = useId();
  const typed = useRef(false);

  useEffect(() => {
    if (!typed.current) return; // don't search for programmatic changes
    const q = text.trim();
    if (q.length < 3) {
      setOptions([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      searchPlaces(q, ctrl.signal)
        .then((r) => {
          setOptions(r);
          setActive(0);
          setOpen(true);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [text]);

  const choose = (p: Place) => {
    typed.current = false;
    setText(p.label);
    setOpen(false);
    onChange(p);
  };

  return (
    <label className="field place">
      <span>{label}</span>
      <input
        value={text}
        placeholder="City, address or place"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        autoComplete="off"
        onChange={(e) => {
          typed.current = true;
          setText(e.target.value);
          if (value) onChange(null);
        }}
        onFocus={() => options.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || !options.length) return;
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, options.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter") choose(options[active]);
          else if (e.key === "Escape") setOpen(false);
          else return;
          e.preventDefault();
        }}
      />
      {loading && <i className="spinner small" aria-hidden />}
      {open && options.length > 0 && (
        <ul className="suggestions" id={listId} role="listbox">
          {options.map((o, i) => (
            <li
              key={`${o.lat},${o.lon}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : ""}
              onMouseDown={() => choose(o)}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}
