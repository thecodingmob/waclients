const { rest, configured } = require("./_supabase");
module.exports = async (req, res) => {
  const slug = String(req.query?.slug || "").slice(0, 80);
  if (!slug || !configured()) return res.status(404).json({ error: "Pitch not found." });
  try {
    const rows = await rest(`pitches?slug=eq.${encodeURIComponent(slug)}&select=*`);
    const pitch = rows && rows[0];
    if (!pitch) return res.status(404).json({ error: "Pitch not found." });
    rest(`pitches?id=eq.${pitch.id}`, { method: "PATCH",
      body: JSON.stringify({ opens: (pitch.opens || 0) + 1, status: pitch.status === "sent" ? "opened" : pitch.status }) }).catch(() => {});
    res.status(200).json({ payload: pitch.payload, watermark: pitch.watermark });
  } catch (e) { res.status(502).json({ error: e.message }); }
};
