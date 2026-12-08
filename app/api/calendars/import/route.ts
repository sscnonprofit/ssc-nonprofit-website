import { assertEdit, readStore, staffSession } from "@/lib/calendars/service";
import { interpretPdf } from "@/lib/calendars/import";
import { isMonth } from "@/lib/calendars/model";
import { extractPdfText } from "@/lib/calendars/pdf-extract";
import { CalendarInputError } from "@/lib/calendars/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Vercel caps request bodies at 4.5 MB; calendar PDFs are usually well under 1 MB.
const MAX_BYTES = 4_400_000;

/**
 * Reads an uploaded calendar PDF and returns draft activities for review.
 * Nothing is saved here: the browser sends the reviewed rows back through the
 * "importMonth" calendar action.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin)
    return Response.json({ error: "Invalid request origin" }, { status: 403 });
  if (Number(request.headers.get("content-length") || 0) > MAX_BYTES + 100_000)
    return Response.json({ error: "That PDF is too large. Upload a file under 4 MB." }, { status: 413 });
  try {
    const actor = await staffSession();
    const form = await request.formData();
    const file = form.get("file");
    const calendarId = String(form.get("calendarId") || "");
    const month = String(form.get("month") || "");
    const fallbackMonth = String(form.get("fallbackMonth") || "");
    const pageValue = form.get("page");
    const page = pageValue === null || pageValue === "" ? undefined : Number(pageValue);
    if (!(file instanceof File)) return Response.json({ error: "Choose a PDF file to import." }, { status: 400 });
    if (file.size > MAX_BYTES) return Response.json({ error: "That PDF is too large. Upload a file under 4 MB." }, { status: 413 });
    if (!isMonth(fallbackMonth) || (month && !isMonth(month)) || (page !== undefined && !Number.isInteger(page)))
      return Response.json({ error: "Invalid month or page" }, { status: 400 });

    const { document: doc } = await readStore();
    const calendar = doc.calendars.find((c) => c.id === calendarId && !c.archived);
    if (!calendar) return Response.json({ error: "Choose a calendar to import into." }, { status: 400 });
    assertEdit(actor, doc, [calendarId]);

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.slice(0, 1024)).indexOf("%PDF-") < 0)
      return Response.json({ error: "That file isn't a PDF." }, { status: 400 });

    let pages;
    try {
      pages = await extractPdfText(bytes);
    } catch (error) {
      const message = (error as Error)?.name === "PasswordException" ? "That PDF is password-protected. Save an unlocked copy and try again." : "Couldn't read that PDF. Try exporting it again from the program that made it.";
      return Response.json({ error: message }, { status: 422 });
    }
    return Response.json(interpretPdf(pages, { doc, calendarId, fallbackMonth, month: month || undefined, page }), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof CalendarInputError)
      return Response.json({ error: error.message }, { status: error.message.includes("Sign in") ? 401 : 403 });
    console.error("Calendar PDF import failed", error);
    return Response.json({ error: "Couldn't read that PDF. Please try again." }, { status: 500 });
  }
}
