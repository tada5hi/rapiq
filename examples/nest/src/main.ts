/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Logger } from '@nestjs/common';
import { createApp } from './app.ts';

const app = await createApp();

await app.listen(Number(process.env.PORT) || 3000);

Logger.log(`Listening on ${await app.getUrl()}/users`, 'Main');
