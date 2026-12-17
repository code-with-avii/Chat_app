// src/store/index.ts
import { configureStore, combineReducers, createAction, type UnknownAction } from "@reduxjs/toolkit";
import { conversationsReducer } from "@/features/conversations/conversationsSlice";
import { messagesReducer } from "@/features/messages/messagesSlice";
import { presenceReducer } from "@/features/presence/presenceSlice";
import { socketMiddleware } from "./socketMiddleware";

export const resetStore = createAction("RESET_STORE");

const appReducer = combineReducers({
  conversations: conversationsReducer,
  messages: messagesReducer,
  presence: presenceReducer,
});

const rootReducer = (state: ReturnType<typeof appReducer> | undefined, action: UnknownAction) => {
  if (action.type === "RESET_STORE") {
    return appReducer(undefined, action);
  }
  return appReducer(state, action);
};

export type RootState = ReturnType<typeof appReducer>;

export const makeStore = () => {
  return configureStore({
    reducer: rootReducer,
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({
        serializableCheck: false,
      }).concat(socketMiddleware),
  });
};

export type AppStore = ReturnType<typeof makeStore>;
export type AppDispatch = AppStore["dispatch"];
