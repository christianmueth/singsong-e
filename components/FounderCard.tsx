import Image from "next/image";

/** Who builds SingSong-E, shown on the About and Support pages. */
export default function FounderCard({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="team" className={`ai-card flex flex-col items-center gap-6 rounded-[2rem] border border-teal-100 bg-white p-7 shadow-sm sm:flex-row sm:items-start ${className}`}>
      <Image src="/founder.webp" alt="Christian Mueth, founder of Muon Mechatronics" width={341} height={341} className="h-28 w-28 shrink-0 rounded-full border-4 border-teal-100 object-cover" />
      <div className="text-center sm:text-left">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Who builds SingSong-E</p>
        <h2 id="team" className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">Christian Mueth, founder</h2>
        <p className="mt-2 text-sm leading-6 text-slate-700">
          Virginia Tech engineer. Former JPMorgan Chase software engineer. Founder of{" "}
          <a href="https://muonmechatronics.com" className="font-medium text-teal-700 underline underline-offset-4 hover:text-teal-900">Muon Mechatronics</a>, the company that makes SingSong-E and{" "}
          <a href="https://mate-e.com" className="font-medium text-teal-700 underline underline-offset-4 hover:text-teal-900">Mate-E</a>.
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-700">Christian designs, builds and supports SingSong-E, so when you write in, you are talking to the person who can fix it.</p>
      </div>
    </section>
  );
}