/**
 * Approving a request puts content on screens, so it goes through the same
 * media check as every other publish (`MediaPublicationService`: the 1080p copy
 * a screen needs, the video gate). Nest gives a controller only what ITS module
 * provides; the check is `@Optional()`, so a controller registered elsewhere
 * boots fine and simply has none. That is how approvals went without it from
 * the day it was added until 2026-12-26: `SubmissionsController` sat in a
 * module of its own.
 */
import 'reflect-metadata';
// ESM-only underneath; the logo cleaner is not the subject here.
jest.mock('isomorphic-dompurify', () => ({}));
import { AppModule } from '../app.module';
import { PlaylistsController } from '../playlists/playlists.controller';
import { MediaPublicationService } from '../schedules/media-publication.service';
import { SchedulesController } from '../schedules/schedules.controller';
import { SubmissionsController } from './submissions.controller';

it('every controller that publishes is registered beside the media check it asks for', () => {
  const controllers: unknown[] = Reflect.getMetadata('controllers', AppModule);
  expect(Reflect.getMetadata('providers', AppModule)).toContain(MediaPublicationService);
  for (const publishes of [SchedulesController, PlaylistsController, SubmissionsController]) {
    expect(Reflect.getMetadata('design:paramtypes', publishes)).toContain(MediaPublicationService);
    expect(controllers).toContain(publishes);
  }
});
