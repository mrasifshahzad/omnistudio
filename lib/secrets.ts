import { randomInt } from "crypto";

const ALPHA = "abcdefghjkmnpqrstuvwxyz23456789";   // no look-alike characters (0/o, 1/l/i)
const PASS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
const rand = (set: string, n: number) => Array.from({ length: n }, () => set[randomInt(set.length)]).join("");

export const newPassword = () => rand(PASS, 12);
export const newUsername = (prefix = "omni") => `${prefix}-` + rand(ALPHA, 6);
