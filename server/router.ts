import { authRouter } from "./auth-router";
import { contentRouter } from "./content-router";
import { gameRouter } from "./game-router";
import { secretSantaRouter } from "./secret-santa-router";
import { createRouter, publicQuery } from "./middleware";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth: authRouter,
  content: contentRouter,
  game: gameRouter,
  secretSanta: secretSantaRouter,

  // TODO: add feature routers here, e.g.
  // todo: createRouter({
  //   list: publicQuery.query(() => findTodos()),
  // }),
});

export type AppRouter = typeof appRouter;
