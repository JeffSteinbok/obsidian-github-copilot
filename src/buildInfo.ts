declare const __GCV_BUILD_COMMIT__: string | undefined;

// Injected only by opt-in local builds; release builds leave it unset to stay reproducible.
export const BUILD_COMMIT = typeof __GCV_BUILD_COMMIT__ === "string" && __GCV_BUILD_COMMIT__ ? __GCV_BUILD_COMMIT__ : undefined;
