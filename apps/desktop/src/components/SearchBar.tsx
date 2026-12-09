import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

interface Props {
  onSearch: (value: string) => void;
}

export default function SearchBar({ onSearch }: Props) {
  const [value, setValue] = useState("");
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      onSearch(value);
    }, 300);
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <Input
      type="search"
      placeholder="Search files and captions…"
      className="w-full max-w-md"
      value={value}
      onChange={(e) => setValue(e.target.value)}
    />
  );
}
