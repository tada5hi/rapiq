/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

/**
 * Guard a property against turning vacuous: a property whose every parse
 * is empty or refused judges nothing and stays green whatever the parser
 * does. After the enclosing `describe`, at least one observed output must
 * have been non-empty.
 */
export function useLiveness(name: string) : (nonEmpty: boolean) => void {
    let observed = 0;
    let live = 0;

    afterAll(() => {
        if (observed > 0) {
            expect(live, `${name}: none of ${observed} parsed outputs was non-empty`).toBeGreaterThan(0);
        }
    });

    return (nonEmpty) => {
        observed++;
        live += nonEmpty ? 1 : 0;
    };
}
