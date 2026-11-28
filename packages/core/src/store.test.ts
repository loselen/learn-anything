import { MemoryStore } from "./store.ts";
import { storeContract } from "./store.contract.ts";

storeContract("MemoryStore", () => new MemoryStore());
