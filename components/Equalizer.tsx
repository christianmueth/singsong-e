/** Little bouncing equalizer bars (styles: .eq in globals.css). Decorative only. */
export default function Equalizer({ className = "", barClassName = "bg-teal-300", height = "h-4" }: { className?: string; barClassName?: string; height?: string }) {
  return (
    <span aria-hidden="true" className={`eq inline-flex items-end gap-[3px] ${height} ${className}`}>
      {[0, 1, 2, 3, 4].map((i) => <span key={i} className={`h-full ${barClassName}`} />)}
    </span>
  );
}
