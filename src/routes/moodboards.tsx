import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/moodboards")({
  beforeLoad: () => {
    throw redirect({ to: "/wishlist" });
  },
});
