"use client";

/**
 * Questions asked in a toast instead of the browser's own pop-ups (confirm and prompt), so they
 * look like the rest of the site and don't block the page. Each resolves once: with the answer, or
 * with "no" (false / null) when the toast is dismissed.
 */
import { useState } from "react";
import { toast } from "sonner";

type ConfirmOptions = {
  /** Smaller text under the question. */
  description?: string;
  /** The button that says yes, e.g. "Delete" or "Download". */
  confirmLabel?: string;
  cancelLabel?: string;
  /** A destructive action (deleting): shown as a warning. */
  danger?: boolean;
};

/** Asks a yes/no question in a toast; true when the person presses the confirm button. */
export function confirmToast(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const answer = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const show = options.danger ? toast.warning : toast;
    show(message, {
      description: options.description,
      duration: Infinity,
      action: { label: options.confirmLabel ?? "OK", onClick: () => answer(true) },
      cancel: { label: options.cancelLabel ?? "Cancel", onClick: () => answer(false) },
      onDismiss: () => answer(false),
      onAutoClose: () => answer(false),
    });
  });
}

type NumberOptions = { min: number; max: number; initial: number; confirmLabel?: string };

function NumberToast({ id, message, options, answer }: { id: string | number; message: string; options: NumberOptions; answer: (value: number | null) => void }) {
  const [value, setValue] = useState(String(options.initial));
  const number = Number(value);
  const valid = Number.isInteger(number) && number >= options.min && number <= options.max;
  const close = (result: number | null) => {
    answer(result);
    toast.dismiss(id);
  };
  return (
    <form
      className="w-[356px] rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-900 shadow-lg"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) close(number);
      }}
    >
      <label className="block font-medium" htmlFor={`toast-number-${id}`}>
        {message}
      </label>
      <div className="mt-2 flex items-center gap-2">
        <input
          id={`toast-number-${id}`}
          type="number"
          min={options.min}
          max={options.max}
          value={value}
          autoFocus
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") close(null);
          }}
          className="w-20 rounded border border-gray-300 px-2 py-1"
        />
        <span className="text-xs text-gray-500">
          {options.min}-{options.max}
        </span>
        <button type="button" onClick={() => close(null)} className="ml-auto rounded px-2 py-1 text-gray-600 hover:bg-gray-100">
          Cancel
        </button>
        <button type="submit" disabled={!valid} className="rounded bg-gray-900 px-3 py-1 font-medium text-white disabled:opacity-40">
          {options.confirmLabel ?? "OK"}
        </button>
      </div>
    </form>
  );
}

/** Asks for a whole number in a toast; null when cancelled or dismissed. */
export function numberToast(message: string, options: NumberOptions): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const answer = (value: number | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    toast.custom((id) => <NumberToast id={id} message={message} options={options} answer={answer} />, {
      duration: Infinity,
      onDismiss: () => answer(null),
      onAutoClose: () => answer(null),
    });
  });
}
