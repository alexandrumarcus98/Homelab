import { PageHeader } from "@/shell/PageHeader";
import { Card } from "@/ui/Card";

export interface PlaceholderViewProps {
  title: string;
  description: string;
}

export function PlaceholderView({ title, description }: PlaceholderViewProps) {
  return (
    <div>
      <PageHeader title={title} description={description} />
      <Card>
        <p className="text-body-md text-on-surface-variant">
          Not reported yet — this view connects to the v2 Ops API in Part B.
        </p>
      </Card>
    </div>
  );
}
