exports.authorizeRoles = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to access this route"
            });
        }

        // Ultra Super Admin has full access to all protected routes
        if (req.user.role === "ultrasuperadmin") {
            return next();
        }

        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to access this route"
            });
        }

        next();
    };
};
