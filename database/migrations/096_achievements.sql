CREATE TABLE IF NOT EXISTS app.user_achievements (
    user_id UUID NOT NULL REFERENCES app.login(user_id) ON DELETE CASCADE,
    achievement_id TEXT NOT NULL,
    earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    announced_at TIMESTAMPTZ,
    PRIMARY KEY (user_id, achievement_id)
);

CREATE TABLE IF NOT EXISTS app.achievement_rewards (
    user_id UUID NOT NULL,
    achievement_id TEXT NOT NULL,
    reward_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'earned' CHECK (status = 'earned'),
    earned_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, achievement_id),
    FOREIGN KEY (user_id, achievement_id)
        REFERENCES app.user_achievements(user_id, achievement_id) ON DELETE CASCADE
);
