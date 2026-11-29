"use client";
import * as React from "react";
import { Provider } from "react-redux";
import { makeStore, type AppStore } from "@/store";
import { checkSession } from "@/store/slices/auth-slice";
import { GuestBootstrap } from "@/lib/guest/guest-bootstrap";

export function ReduxProvider({ children }: { children: React.ReactNode }) {
  const [store] = React.useState<AppStore>(() => makeStore());
  React.useEffect(() => { void store.dispatch(checkSession()); }, [store]);
  return <Provider store={store}><GuestBootstrap />{children}</Provider>;
}
