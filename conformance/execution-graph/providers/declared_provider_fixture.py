class DeclaredProviderFixture:
    def __init__(self, prefix: str) -> None:
        self.prefix = prefix
        self.closed = False

    def read_prefix(self) -> str:
        return self.prefix
    def invoke(self, input_value):
        if isinstance(input_value, list):
            return {
                "passed": all(item["actual"] == item["expected"] for item in input_value),
                "cases": [item["caseId"] for item in input_value],
            }
        return {
            "caseId": input_value["caseId"],
            "actual": input_value["actual"],
            "expected": input_value["expected"],
        }

    def close(self) -> None:
        self.closed = True


def connect(prefix: str) -> DeclaredProviderFixture:
    return DeclaredProviderFixture(prefix)
