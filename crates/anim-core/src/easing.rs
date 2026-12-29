//! Pure deterministic easing curves (including `step` for discrete integer transitions).

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Ease {
    Linear,
    #[default]
    InOut,
    OutCubic,
    InCubic,
    Spring,
    Step,
}

impl Ease {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "linear" => Some(Self::Linear),
            "in_out" | "inout" | "ease" => Some(Self::InOut),
            "out_cubic" | "out" => Some(Self::OutCubic),
            "in_cubic" | "in" => Some(Self::InCubic),
            "spring" | "bounce" => Some(Self::Spring),
            "step" | "hold" => Some(Self::Step),
            _ => None,
        }
    }

    pub fn apply(self, raw_u: f32) -> f32 {
        let u = raw_u.clamp(0.0, 1.0);
        match self {
            Self::Linear => u,
            Self::InOut => {
                if u < 0.5 {
                    4.0 * u * u * u
                } else {
                    1.0 - (-2.0 * u + 2.0).powi(3) / 2.0
                }
            }
            Self::OutCubic => 1.0 - (1.0 - u).powi(3),
            Self::InCubic => u * u * u,
            Self::Spring => {
                if u == 0.0 || u == 1.0 {
                    u
                } else {
                    let decay = (-7.0 * u).exp();
                    1.0 - decay * (u * 13.0).cos()
                }
            }
            Self::Step => {
                if u >= 1.0 {
                    1.0
                } else {
                    0.0
                }
            }
        }
    }
}
