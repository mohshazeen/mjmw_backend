const axios = require("axios");
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const ENV_PATH = path.resolve(__dirname, "../.env");
const NOTIFY_SEND_URL = "https://app.notify.lk/api/v1/send";
const DEFAULT_SENDER_ID = "NotifyDEMO";
const envLoadTimeMs = Date.now();

function getNotifyConfig() {
    let userId = (process.env.NOTIFY_USER_ID || "").trim();
    let apiKey = (process.env.NOTIFY_API_KEY || "").trim();
    let senderId = (process.env.NOTIFY_SENDER_ID || "").trim();

    // Reload Notify.lk keys if .env was modified after process startup (nodemon ignores .env by default)
    try {
        if (fs.existsSync(ENV_PATH)) {
            const stat = fs.statSync(ENV_PATH);
            if (stat.mtimeMs > envLoadTimeMs) {
                const parsed = dotenv.parse(fs.readFileSync(ENV_PATH));
                if (parsed.NOTIFY_USER_ID) userId = parsed.NOTIFY_USER_ID.trim();
                if (parsed.NOTIFY_API_KEY) apiKey = parsed.NOTIFY_API_KEY.trim();
                if (parsed.NOTIFY_SENDER_ID) senderId = parsed.NOTIFY_SENDER_ID.trim();
            }
        }
    } catch {
        // Fall back to existing process.env values if .env cannot be read
    }

    return {
        userId,
        apiKey,
        senderId: senderId || DEFAULT_SENDER_ID,
    };
}

function isUnregisteredSenderError(error) {
    const data = error?.response?.data;
    const errors = Array.isArray(data?.errors) ? data.errors : [];
    const combined = [data?.message, error?.message, ...errors]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
    return combined.includes("sender id") && combined.includes("not registered");
}

async function dispatchNotifySMS({ userId, apiKey, senderId, phone, message }) {
    const response = await axios.get(NOTIFY_SEND_URL, {
        params: {
            user_id: userId,
            api_key: apiKey,
            sender_id: senderId,
            to: phone,
            message,
        },
        timeout: 10000,
    });

    if (response.data?.status !== "success") {
        const errMsg = Array.isArray(response.data?.errors)
            ? response.data.errors.join(", ")
            : response.data?.message || "SMS failed";
        const err = new Error(errMsg);
        err.response = { status: response.status, data: response.data };
        throw err;
    }

    return response.data;
}

/**
 * Send an SMS via Notify.lk, normalizing Sri Lankan numbers and falling back
 * to NotifyDEMO if a configured custom Sender ID is not yet approved on the account.
 */
const sendSMS = async (to, message) => {
    let phone = String(to || "").replace(/\D/g, "");

    if (phone.startsWith("0")) {
        phone = "94" + phone.slice(1);
    } else if (phone.length === 9 && phone.startsWith("7")) {
        phone = "94" + phone;
    }

    if (!phone.startsWith("94") || phone.length !== 11) {
        throw new Error("Invalid phone format: " + phone);
    }

    const { userId, apiKey, senderId } = getNotifyConfig();
    if (!userId || !apiKey) {
        throw new Error("Notify.lk credentials (NOTIFY_USER_ID / NOTIFY_API_KEY) are missing");
    }

    try {
        const data = await dispatchNotifySMS({ userId, apiKey, senderId, phone, message });
        console.log("SMS Sent:", phone, data);
        return data;
    } catch (error) {
        if (senderId !== DEFAULT_SENDER_ID && isUnregisteredSenderError(error)) {
            console.warn(
                `[Notify.lk] Sender ID "${senderId}" is not registered to account ${userId}. Retrying with "${DEFAULT_SENDER_ID}"...`
            );
            try {
                const fallbackData = await dispatchNotifySMS({
                    userId,
                    apiKey,
                    senderId: DEFAULT_SENDER_ID,
                    phone,
                    message,
                });
                console.log(`SMS Sent (fallback sender ${DEFAULT_SENDER_ID}):`, phone, fallbackData);
                return fallbackData;
            } catch (fallbackError) {
                console.error(
                    "Notify.lk SMS Fallback Error:",
                    fallbackError.response?.data || fallbackError.message
                );
                throw fallbackError;
            }
        }

        console.error(
            "Notify.lk SMS Error:",
            error.response?.data || error.message
        );
        throw error;
    }
};

module.exports = sendSMS;
