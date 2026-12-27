import Link from "next/link";

const items = [
  { href: "/app/workspace", label: "Studio", icon: "M12 3v12m0 0a3 3 0 1 1-3-3m3 3V7l6-2v8m0 0a3 3 0 1 1-3-3" },
  { href: "/app/workspace/presentations", label: "Briefs", icon: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" },
  { href: "/app/workspace/tools", label: "Premium", icon: "m12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7L12 3Z" },
];

/** The studio's header card, laid out like Mate-E's "Current project" card: a title, and the sections as icon tabs. */
export default function WorkspaceSectionNav({ currentPath }: { currentPath: string }) {
  return (
    <section className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">SingSong-E</p>
      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950">Music studio</h1>
        <nav aria-label="Studio" className="flex w-fit gap-1 rounded-full border border-slate-200 bg-slate-50 p-1">
          {items.map((item) => {
            const active = currentPath === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={active
                  ? "ai-tab-on flex items-center gap-1.5 rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white"
                  : "flex items-center gap-1.5 rounded-full bg-transparent px-4 py-2 text-sm font-medium text-slate-700 hover:bg-white hover:text-slate-950"}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d={item.icon} /></svg>
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </section>
  );
}