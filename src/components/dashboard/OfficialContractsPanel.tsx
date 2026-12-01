import { OfficialContractPage } from "@/components/contracts/OfficialContractPage";

export function OfficialContractsPanel({ platform = false }: { platform?: boolean }) {
  return <OfficialContractPage platform={platform} />;
}