const { publicConfig, configured } = require("./_supabase");
module.exports = (req, res) => res.status(200).json({ configured: configured(), ...publicConfig() });
