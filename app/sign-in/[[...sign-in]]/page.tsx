import Link from "next/link";
import AiSurface from "@/components/AiSurface";

export default function Page() {
	return (
		<AiSurface>
		<main className="mx-auto flex min-h-[calc(100vh-64px)] max-w-5xl items-center gap-10 px-6 py-12">
			<section className="max-w-xl space-y-4">
				<p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Studio access</p>
				<h1 className="ai-title pb-1 text-4xl font-semibold tracking-tight">Sign in to continue your music workspace.</h1>
				<p className="text-sm leading-7 text-slate-600">
					Your project notes, arrangement ideas, and session continuity live behind your personal studio session.
				</p>
			</section>
			<div className="ai-card ai-ring w-full max-w-md rounded-3xl border border-teal-100 bg-white p-4 shadow-sm">
				<div className="space-y-4 rounded-2xl bg-teal-50/50 p-6">
					<h2 className="text-xl font-semibold text-slate-950">Continue your studio session</h2>
					<p className="text-sm leading-6 text-slate-600">
						Use the sign-in button in the site header or on the home page to reopen your projects and session history.
					</p>
					<Link href="/" className="inline-flex rounded-full bg-teal-600 px-4 py-3 text-sm font-medium text-white hover:bg-teal-700">
						Return home
					</Link>
					<p className="text-xs leading-5 text-slate-500">The stable sign-in entry point currently lives on the home page.</p>
				</div>
			</div>
		</main>
		</AiSurface>
	);
}
