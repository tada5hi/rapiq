/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

/**
 * Guard a property against turning vacuous: a property whose every run
 * parses to an empty output (or fails) judges nothing, and would stay
 * green whatever the parser does. Call `observe()` once per parsed
 * output; after the enclosing `describe`, at least one output observed
 * must have been non-empty. A property filtered out of the run (no
 * output observed) is not judged.
 */
export function useLiveness(name: string) : { observe: (nonEmpty: boolean) => void } {
    let observed = 0;
    let live = 0;

    afterAll(() => {
        if (observed > 0) {
            expect(live, `${name}: none of ${observed} parsed outputs was non-empty`).toBeGreaterThan(0);
        }
    });

    return {
        observe: (nonEmpty) => {
            observed++;

            if (nonEmpty) {
                live++;
            }
        },
    };
}
