import { CheckCircleIcon } from "@heroicons/react/24/solid";

export default function DoneCircle({ done, className }: { done: boolean; className: string }) {
  return done ? (
    <CheckCircleIcon className={`${className} text-success-500`} aria-hidden="true" />
  ) : (
    <span className={`${className} block rounded-full border-[1.5px] border-current`} aria-hidden="true" />
  );
}
