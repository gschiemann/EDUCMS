import { useCallback, useEffect, useRef, type InputHTMLAttributes } from 'react';
import { useBuilderStore } from './useBuilderStore';

/**
 * A field that writes to the design on every keystroke (the bottom bar's
 * font size and rotation, the background's CSS text) keeps one visit to the
 * field as ONE Undo step: typing "173" used to leave three steps ("1", "17",
 * "173"), so one Undo landed on a value nobody chose.
 *
 * Focus opens an edit; leaving the field — or the field going away while it
 * still has focus — closes it. Opening an edit is not an edit: a visit that
 * types nothing writes nothing, adds no Undo step and marks nothing unsaved
 * (the store pushes the snapshot on the first real change). If an edit is
 * already open (a gesture in progress), the field joins it and leaves its
 * closing to whoever opened it.
 */
export function useEditBurst(): { onFocus: () => void; onBlur: () => void } {
  const opened = useRef(false);
  const end = useCallback(() => {
    if (!opened.current) return;
    opened.current = false;
    useBuilderStore.getState().endTransaction();
  }, []);
  const begin = useCallback(() => {
    const st = useBuilderStore.getState();
    if (opened.current || st.activeTransaction) return;
    st.beginTransaction();
    opened.current = true;
  }, []);
  useEffect(() => end, [end]);
  return { onFocus: begin, onBlur: end };
}

/**
 * An `<input>` that writes as it is typed in, kept to one Undo step per
 * visit (see `useEditBurst`). Its own component so the edit also closes when
 * this input leaves the page while it has focus — a browser does not always
 * fire blur for a removed element.
 */
export function BurstInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const burst = useEditBurst();
  const { onFocus, onBlur, ...rest } = props;
  return (
    <input
      {...rest}
      onFocus={(e) => { burst.onFocus(); onFocus?.(e); }}
      onBlur={(e) => { burst.onBlur(); onBlur?.(e); }}
    />
  );
}
