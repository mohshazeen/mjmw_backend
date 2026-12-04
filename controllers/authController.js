const User = require("../models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const sendSMS = require("../utils/sendSMS");

// Helper: Clean Sri Lankan mobile number
const cleanPhone = (raw) => {
    if (!raw) return "";
    let p = String(raw).replace(/\D/g, "");
    if (p.startsWith("0")) {
        p = "94" + p.slice(1);
    }
    return p;
};

// Helper: Mask phone number for security
const maskPhone = (phone) => {
    if (!phone || phone.length < 4) return "registered phone";
    return phone.slice(0, 4) + " *** **" + phone.slice(-2);
};

// =======================
// Token Generators
// =======================

const generateAccessToken = (user) => {
    return jwt.sign(
        { id: user._id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
    );
};

const generateRefreshToken = (user) => {
    return jwt.sign(
        { id: user._id },
        process.env.JWT_REFRESH_SECRET,
        { expiresIn: "7d" }
    );
};

// =======================
// Create User / Admin
// =======================

exports.createAdmin = async (req, res) => {
    try {
        const { name, email, password, phone, role } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({ message: "Name, email, and password are required" });
        }

        if (String(password).length < 8) {
            return res.status(400).json({ message: "Password must be at least 8 characters" });
        }

        const requestedRole = (role || "admin").toLowerCase().trim();
        const ultraAllowedRoles = ["ultrasuperadmin", "superadmin", "admin", "cashier"];
        const superAllowedRoles = ["admin", "cashier"];

        const isUltra = req.user?.role === "ultrasuperadmin";
        const allowedRoles = isUltra ? ultraAllowedRoles : superAllowedRoles;

        if (!allowedRoles.includes(requestedRole)) {
            return res.status(403).json({
                message: isUltra
                    ? "Invalid user role specified"
                    : "Only the Ultra Super Admin can create Super Admin or Ultra Super Admin accounts"
            });
        }

        const exists = await User.findOne({ email: email.toLowerCase().trim() });
        if (exists)
            return res.status(400).json({ message: "User with this email already exists" });

        let formattedPhone = "";
        if (phone) {
            formattedPhone = cleanPhone(phone);
            if (!formattedPhone.startsWith("94") || formattedPhone.length !== 11) {
                return res.status(400).json({
                    message: "Invalid phone format. Please enter a valid Sri Lankan mobile number (e.g. 07XXXXXXXX or 947XXXXXXXX)"
                });
            }
        }

        const hashed = await bcrypt.hash(password, 12);

        const createdUser = await User.create({
            name: name.trim(),
            email: email.toLowerCase().trim(),
            password: hashed,
            role: requestedRole,
            phone: formattedPhone,
            isSuspended: false
        });

        res.status(201).json({
            success: true,
            message: `${requestedRole.toUpperCase()} account created successfully`,
            user: {
                _id: createdUser._id,
                name: createdUser.name,
                email: createdUser.email,
                role: createdUser.role,
                phone: createdUser.phone,
                isSuspended: createdUser.isSuspended
            }
        });

    } catch (error) {
        console.error("Create admin error:", error);
        res.status(500).json({ message: "Create user failed" });
    }
};

// =======================
// Register User (Internal)
// =======================

exports.registerUser = async (req, res) => {
    try {
        const { name, email, password, role, phone } = req.body;

        const exists = await User.findOne({ email: email.toLowerCase().trim() });
        if (exists)
            return res.status(400).json({ message: "User already exists" });

        const hashed = await bcrypt.hash(password, 12);

        await User.create({
            name,
            email: email.toLowerCase().trim(),
            password: hashed,
            role: role || "admin",
            phone: phone ? cleanPhone(phone) : "",
            isSuspended: false
        });

        res.status(201).json({ message: "User created successfully" });

    } catch (error) {
        res.status(500).json({ message: "Registration failed" });
    }
};

// =======================
// Login - Step 1 (Mandatory 2FA OTP)
// =======================

exports.loginUser = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ message: "Email and password are required" });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });

        if (!user) {
            return res.status(401).json({ message: "Invalid email or password" });
        }

        if (user.isSuspended) {
            return res.status(403).json({
                message: "Your account has been suspended. Please contact the Ultra Super Admin.",
                suspended: true
            });
        }

        const match = await bcrypt.compare(password, user.password);

        if (!match) {
            return res.status(401).json({ message: "Invalid email or password" });
        }

        // Case A: User has no phone set up for 2FA OTP
        if (!user.phone) {
            return res.status(200).json({
                requirePhoneSetup: true,
                email: user.email,
                name: user.name,
                message: "No contact number is linked to your account. Please provide your mobile number to receive your login OTP."
            });
        }

        // Case B: Generate 6-digit OTP and send via Notify.lk SMS
        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        user.loginOtp = otp;
        user.loginOtpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
        user.otpAttempts = 0;
        await user.save();

        const masked = maskPhone(user.phone);

        try {
            await sendSMS(
                user.phone,
                `Your MJMW Admin login OTP is ${otp}. Valid for 10 minutes. Do not share this code.`
            );
            console.log(`[AUTH 2FA] OTP SMS successfully dispatched to ${user.email} (${user.phone})`);
        } catch (smsError) {
            console.error(`[AUTH 2FA ERROR] SMS dispatch failed for ${user.phone}:`, smsError.message);
            // Console backup log so admin is never locked out during network/gateway downtime
            console.log(`[AUTH 2FA BACKUP] Temporary OTP for ${user.email}: ${otp}`);
        }

        return res.status(200).json({
            otpRequired: true,
            email: user.email,
            phone: masked,
            message: `A 6-digit verification code has been sent via SMS to ${masked}.`
        });

    } catch (error) {
        console.error("Login error:", error);
        res.status(500).json({ message: "Login failed" });
    }
};

// =======================
// Setup Phone & Send OTP
// =======================

exports.setupPhoneAndSendOTP = async (req, res) => {
    try {
        const { email, password, phone } = req.body;

        if (!email || !password || !phone) {
            return res.status(400).json({
                message: "Email, password, and mobile number are required"
            });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user) {
            return res.status(401).json({ message: "Invalid credentials" });
        }

        if (user.isSuspended) {
            return res.status(403).json({
                message: "Your account has been suspended. Please contact the Ultra Super Admin.",
                suspended: true
            });
        }

        const match = await bcrypt.compare(password, user.password);
        if (!match) {
            return res.status(401).json({ message: "Invalid password confirmation" });
        }

        const formatted = cleanPhone(phone);
        if (!formatted.startsWith("94") || formatted.length !== 11) {
            return res.status(400).json({
                message: "Please enter a valid Sri Lankan mobile number (e.g. 07XXXXXXXX or 947XXXXXXXX)"
            });
        }

        user.phone = formatted;

        // Generate 6-digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        user.loginOtp = otp;
        user.loginOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.otpAttempts = 0;
        await user.save();

        const masked = maskPhone(formatted);

        try {
            await sendSMS(
                user.phone,
                `Your MJMW Admin login OTP is ${otp}. Valid for 10 minutes. Do not share this code.`
            );
            console.log(`[AUTH 2FA] Phone setup OTP SMS dispatched to ${user.email} (${user.phone})`);
        } catch (smsError) {
            console.error(`[AUTH 2FA ERROR] SMS dispatch failed:`, smsError.message);
            console.log(`[AUTH 2FA BACKUP] Temporary OTP for ${user.email}: ${otp}`);
        }

        return res.status(200).json({
            otpRequired: true,
            email: user.email,
            phone: masked,
            message: `Contact number registered! A 6-digit verification code has been sent to ${masked}.`
        });

    } catch (error) {
        console.error("Setup phone error:", error);
        res.status(500).json({ message: "Failed to setup phone number" });
    }
};

// =======================
// Verify Login OTP - Step 2
// =======================

exports.verifyLoginOTP = async (req, res) => {
    try {
        const { email, otp } = req.body;

        if (!email || !otp) {
            return res.status(400).json({ message: "Email and OTP verification code are required" });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user) {
            return res.status(400).json({ message: "User account not found" });
        }

        if (user.isSuspended) {
            return res.status(403).json({
                message: "Your account has been suspended. Please contact the Ultra Super Admin.",
                suspended: true
            });
        }

        if (!user.loginOtp || !user.loginOtpExpires) {
            return res.status(400).json({ message: "No active OTP request found. Please login again." });
        }

        if (Date.now() > new Date(user.loginOtpExpires).getTime()) {
            user.loginOtp = null;
            user.loginOtpExpires = null;
            await user.save();
            return res.status(400).json({ message: "Verification code has expired. Please request a new code." });
        }

        if (user.otpAttempts >= 5) {
            user.loginOtp = null;
            user.loginOtpExpires = null;
            user.otpAttempts = 0;
            await user.save();
            return res.status(429).json({ message: "Too many incorrect OTP attempts. Please login again." });
        }

        if (user.loginOtp !== String(otp).trim()) {
            user.otpAttempts = (user.otpAttempts || 0) + 1;
            await user.save();
            const remaining = 5 - user.otpAttempts;
            return res.status(400).json({
                message: `Invalid verification code. ${remaining > 0 ? remaining + " attempt(s) remaining." : "Please login again."}`
            });
        }

        // OTP Verified successfully!
        user.loginOtp = null;
        user.loginOtpExpires = null;
        user.otpAttempts = 0;

        const accessToken = generateAccessToken(user);
        const refreshToken = generateRefreshToken(user);

        user.refreshToken = refreshToken;
        await user.save();

        res.cookie("refreshToken", refreshToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: process.env.NODE_ENV === "production" ? "none" : "lax"
        });

        res.json({
            accessToken,
            name: user.name,
            email: user.email,
            role: user.role
        });

    } catch (error) {
        console.error("Verify OTP error:", error);
        res.status(500).json({ message: "OTP verification failed" });
    }
};

// =======================
// Resend Login OTP
// =======================

exports.resendLoginOTP = async (req, res) => {
    try {
        const { email } = req.body;

        if (!email) {
            return res.status(400).json({ message: "Email is required" });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user || !user.phone) {
            return res.status(400).json({ message: "Cannot resend OTP. User or registered phone number not found." });
        }

        if (user.isSuspended) {
            return res.status(403).json({
                message: "Your account has been suspended. Please contact the Ultra Super Admin.",
                suspended: true
            });
        }

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        user.loginOtp = otp;
        user.loginOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.otpAttempts = 0;
        await user.save();

        const masked = maskPhone(user.phone);

        try {
            await sendSMS(
                user.phone,
                `Your new MJMW Admin login OTP is ${otp}. Valid for 10 minutes. Do not share this code.`
            );
            console.log(`[AUTH 2FA] Resent OTP to ${user.email} (${user.phone})`);
        } catch (smsError) {
            console.error(`[AUTH 2FA ERROR] Resend SMS failed:`, smsError.message);
            console.log(`[AUTH 2FA BACKUP] Temporary OTP for ${user.email}: ${otp}`);
        }

        res.json({
            success: true,
            phone: masked,
            message: `A new OTP verification code has been sent to ${masked}`
        });

    } catch (error) {
        console.error("Resend OTP error:", error);
        res.status(500).json({ message: "Failed to resend OTP" });
    }
};

// =======================
// User Management (Superadmin / Ultra Superadmin)
// =======================

exports.getAdmins = async (req, res) => {
    try {
        const admins = await User.find()
            .select("name email role phone isSuspended suspendedAt suspendedReason createdAt")
            .sort({ createdAt: -1 });
        res.json(admins);
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch users" });
    }
};

exports.updateAdminPhone = async (req, res) => {
    try {
        const { adminId } = req.params;
        const { phone } = req.body;

        const targetUser = await User.findById(adminId);
        if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
        }

        if (
            (targetUser.role === "ultrasuperadmin" || targetUser.role === "superadmin") &&
            req.user.role !== "ultrasuperadmin" &&
            String(req.user._id) !== String(adminId)
        ) {
            return res.status(403).json({
                message: "Only the Ultra Super Admin can modify Super Admin accounts"
            });
        }

        const formatted = cleanPhone(phone);
        if (!formatted.startsWith("94") || formatted.length !== 11) {
            return res.status(400).json({ message: "Invalid phone number format. Must be a valid Sri Lankan mobile number." });
        }

        targetUser.phone = formatted;
        await targetUser.save();

        res.json({
            success: true,
            message: "User contact phone updated successfully",
            admin: {
                _id: targetUser._id,
                name: targetUser.name,
                email: targetUser.email,
                role: targetUser.role,
                phone: targetUser.phone,
                isSuspended: targetUser.isSuspended
            }
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update phone" });
    }
};

// =======================
// Suspend & Resume Users (Ultra Superadmin Only)
// =======================

exports.suspendUser = async (req, res) => {
    try {
        const { adminId } = req.params;
        const reason = req.body?.reason ? String(req.body.reason).trim() : "";

        if (String(req.user._id) === String(adminId)) {
            return res.status(400).json({ message: "You cannot suspend your own account" });
        }

        const user = await User.findById(adminId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        user.isSuspended = true;
        user.suspendedAt = new Date();
        user.suspendedReason = reason;
        user.refreshToken = null;
        await user.save();

        res.json({
            success: true,
            message: `${user.name} (${user.email}) has been suspended.`,
            user: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                isSuspended: user.isSuspended,
                suspendedAt: user.suspendedAt
            }
        });
    } catch (error) {
        console.error("Suspend user error:", error);
        res.status(500).json({ message: "Failed to suspend user" });
    }
};

exports.resumeUser = async (req, res) => {
    try {
        const { adminId } = req.params;

        const user = await User.findById(adminId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        user.isSuspended = false;
        user.suspendedAt = null;
        user.suspendedReason = "";
        await user.save();

        res.json({
            success: true,
            message: `${user.name} (${user.email}) has been resumed.`,
            user: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                isSuspended: user.isSuspended
            }
        });
    } catch (error) {
        console.error("Resume user error:", error);
        res.status(500).json({ message: "Failed to resume user" });
    }
};

// =======================
// Profile & Change Password (Any Logged-in User)
// =======================

exports.getProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user._id).select(
            "name email role phone isSuspended createdAt"
        );
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }
        res.json(user);
    } catch (error) {
        res.status(500).json({ message: "Failed to load profile" });
    }
};

exports.changePassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ message: "Current password and new password are required" });
        }

        if (String(newPassword).length < 8) {
            return res.status(400).json({ message: "New password must be at least 8 characters" });
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        const isMatch = await bcrypt.compare(currentPassword, user.password);
        if (!isMatch) {
            return res.status(400).json({ message: "Current password is incorrect" });
        }

        user.password = await bcrypt.hash(newPassword, 12);
        await user.save();

        res.json({
            success: true,
            message: "Password updated successfully"
        });
    } catch (error) {
        console.error("Change password error:", error);
        res.status(500).json({ message: "Failed to update password" });
    }
};

// =======================
// Refresh Token
// =======================

exports.refreshToken = async (req, res) => {
    try {
        const token = req.cookies.refreshToken;

        if (!token)
            return res.status(401).json({ message: "No refresh token" });

        const decoded = jwt.verify(
            token,
            process.env.JWT_REFRESH_SECRET
        );

        const user = await User.findById(decoded.id);

        if (!user || user.refreshToken !== token)
            return res.status(401).json({ message: "Invalid refresh token" });

        if (user.isSuspended) {
            res.clearCookie("refreshToken", {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: process.env.NODE_ENV === "production" ? "none" : "lax"
            });
            return res.status(403).json({
                message: "Your account has been suspended. Please contact the Ultra Super Admin.",
                suspended: true
            });
        }

        const newAccessToken = generateAccessToken(user);

        res.json({
            accessToken: newAccessToken,
            name: user.name,
            email: user.email,
            role: user.role
        });

    } catch (error) {
        res.status(401).json({ message: "Invalid refresh token" });
    }
};

// =======================
// Logout
// =======================

exports.logoutUser = async (req, res) => {
    try {
        const token = req.cookies.refreshToken;

        if (token) {
            const user = await User.findOne({ refreshToken: token });
            if (user) {
                user.refreshToken = null;
                await user.save();
            }
        }

        res.clearCookie("refreshToken", {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite:
                process.env.NODE_ENV === "production" ? "none" : "lax"
        });

        res.json({ message: "Logged out successfully" });

    } catch (error) {
        res.status(500).json({ message: "Logout failed" });
    }
};

// =======================
// Forgot Password (Send OTP to Mobile Number)
// =======================

exports.forgotPassword = async (req, res) => {
    try {
        const rawIdentifier = String(req.body.email || req.body.identifier || "").trim();
        if (!rawIdentifier) {
            return res.status(400).json({ message: "Email address or registered mobile number is required" });
        }

        const cleaned = cleanPhone(rawIdentifier);
        const query = rawIdentifier.includes("@")
            ? { email: rawIdentifier.toLowerCase() }
            : {
                $or: [
                    { email: rawIdentifier.toLowerCase() },
                    ...(cleaned ? [{ phone: cleaned }] : [])
                ]
            };

        const user = await User.findOne(query);

        if (!user) {
            return res.status(404).json({ message: "No user account found with that email or mobile number" });
        }

        if (user.isSuspended) {
            return res.status(403).json({
                message: "Your account has been suspended. Please contact the Ultra Super Admin.",
                suspended: true
            });
        }

        if (!user.phone) {
            return res.status(400).json({
                message: "No mobile number is linked to this account. Please contact the Ultra Super Admin."
            });
        }

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        user.resetPasswordOtp = otp;
        user.resetPasswordOtpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
        user.resetOtpAttempts = 0;
        await user.save();

        const masked = maskPhone(user.phone);

        try {
            await sendSMS(
                user.phone,
                `Welipitiya Mohiyadeen Jumma Mosque & Goda Uda Mosque\nYour password reset OTP is ${otp}. Valid for 10 minutes. Do not share this code.`
            );
            console.log(`[AUTH RESET OTP] Password reset OTP sent to ${user.email} (${user.phone})`);
        } catch (smsError) {
            console.error(`[AUTH RESET OTP ERROR] SMS dispatch failed for ${user.phone}:`, smsError.message);
            console.log(`[AUTH RESET OTP BACKUP] Temporary Reset OTP for ${user.email}: ${otp}`);
        }

        res.json({
            success: true,
            email: user.email,
            phone: masked,
            message: `A 6-digit password reset OTP has been sent via SMS to ${masked}.`
        });

    } catch (error) {
        console.error("Forgot password OTP error:", error);
        res.status(500).json({ message: "Failed to send password reset OTP" });
    }
};

// =======================
// Reset Password via Mobile OTP
// =======================

exports.resetPasswordWithOTP = async (req, res) => {
    try {
        const { email, identifier, otp, newPassword } = req.body;
        const rawIdentifier = String(email || identifier || "").trim();

        if (!rawIdentifier || !otp || !newPassword) {
            return res.status(400).json({
                message: "Account email/mobile, OTP code, and new password are required"
            });
        }

        if (String(newPassword).length < 8) {
            return res.status(400).json({
                message: "New password must be at least 8 characters"
            });
        }

        const cleaned = cleanPhone(rawIdentifier);
        const user = await User.findOne(
            rawIdentifier.includes("@")
                ? { email: rawIdentifier.toLowerCase() }
                : {
                    $or: [
                        { email: rawIdentifier.toLowerCase() },
                        ...(cleaned ? [{ phone: cleaned }] : [])
                    ]
                }
        );

        if (!user) {
            return res.status(404).json({ message: "User account not found" });
        }

        if (user.isSuspended) {
            return res.status(403).json({
                message: "Your account has been suspended. Please contact the Ultra Super Admin.",
                suspended: true
            });
        }

        if (!user.resetPasswordOtp || !user.resetPasswordOtpExpires) {
            return res.status(400).json({
                message: "No active password reset OTP request found. Please request a new OTP."
            });
        }

        if (Date.now() > new Date(user.resetPasswordOtpExpires).getTime()) {
            user.resetPasswordOtp = null;
            user.resetPasswordOtpExpires = null;
            user.resetOtpAttempts = 0;
            await user.save();
            return res.status(400).json({
                message: "Password reset OTP has expired. Please request a new code."
            });
        }

        if (user.resetOtpAttempts >= 5) {
            user.resetPasswordOtp = null;
            user.resetPasswordOtpExpires = null;
            user.resetOtpAttempts = 0;
            await user.save();
            return res.status(429).json({
                message: "Too many incorrect OTP attempts. Please request a new reset code."
            });
        }

        if (user.resetPasswordOtp !== String(otp).trim()) {
            user.resetOtpAttempts = (user.resetOtpAttempts || 0) + 1;
            await user.save();
            const remaining = 5 - user.resetOtpAttempts;
            return res.status(400).json({
                message: `Invalid OTP code. ${remaining > 0 ? remaining + " attempt(s) remaining." : "Please request a new code."}`
            });
        }

        user.password = await bcrypt.hash(newPassword, 12);
        user.resetPasswordOtp = null;
        user.resetPasswordOtpExpires = null;
        user.resetOtpAttempts = 0;
        user.refreshToken = null;
        await user.save();

        res.json({
            success: true,
            message: "Password reset successful. Please log in with your new password."
        });

    } catch (error) {
        console.error("Reset password via OTP error:", error);
        res.status(500).json({ message: "Password reset failed" });
    }
};

// =======================
// Legacy Token Reset Password (Preserved)
// =======================

exports.resetPassword = async (req, res) => {
    try {
        const hashedToken = crypto
            .createHash("sha256")
            .update(req.params.token)
            .digest("hex");

        const user = await User.findOne({
            resetPasswordToken: hashedToken,
            resetPasswordExpire: { $gt: Date.now() }
        });

        if (!user)
            return res.status(400).json({
                message: "Token invalid or expired"
            });

        user.password = await bcrypt.hash(
            req.body.password,
            12
        );

        user.resetPasswordToken = undefined;
        user.resetPasswordExpire = undefined;

        await user.save();

        res.json({ message: "Password reset successful" });

    } catch (error) {
        res.status(500).json({ message: "Reset failed" });
    }
};
