require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");
const bcrypt = require("bcryptjs");

const ULTRA_ADMIN_EMAIL = process.env.ULTRA_ADMIN_EMAIL || "ultra@mjmw.lk";
const ULTRA_ADMIN_PASSWORD = process.env.ULTRA_ADMIN_PASSWORD || "Welipitiya@2026";

const createSuperAdmin = async () => {
    try {
        const existingUltra = await User.findOne({
            email: ULTRA_ADMIN_EMAIL.toLowerCase().trim()
        });

        if (!existingUltra) {
            const hashedPassword = await bcrypt.hash(ULTRA_ADMIN_PASSWORD, 12);

            await User.create({
                name: "Ultra Super Admin",
                email: ULTRA_ADMIN_EMAIL.toLowerCase().trim(),
                password: hashedPassword,
                role: "ultrasuperadmin",
                isSuspended: false
            });

            console.log(`✅ Ultra Super Admin seeded (${ULTRA_ADMIN_EMAIL})`);
        } else {
            let updated = false;
            if (existingUltra.role !== "ultrasuperadmin") {
                existingUltra.role = "ultrasuperadmin";
                updated = true;
            }
            if (existingUltra.isSuspended) {
                existingUltra.isSuspended = false;
                existingUltra.suspendedAt = null;
                existingUltra.suspendedReason = "";
                updated = true;
            }
            if (updated) {
                await existingUltra.save();
            }
            console.log(`ℹ️ Ultra Super Admin already exists (${ULTRA_ADMIN_EMAIL})`);
        }
    } catch (error) {
        console.error("❌ Ultra Super Admin seed error:", error.message);
    }
};

// Allow standalone execution: node utils/createSuperAdmin.js
if (require.main === module) {
    const dns = require("node:dns");
    dns.setServers(["1.1.1.1", "8.8.8.8"]);
    (async () => {
        try {
            await mongoose.connect(process.env.MONGO_URI);
            await createSuperAdmin();
            process.exit(0);
        } catch (err) {
            console.error("❌ Seed script failed:", err.message);
            process.exit(1);
        }
    })();
}

module.exports = createSuperAdmin;
