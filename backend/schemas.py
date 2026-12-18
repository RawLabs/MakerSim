from typing import Annotated, Literal

from pydantic import BaseModel, Field, ConfigDict, field_validator
import math

Finite = Annotated[float, Field(allow_inf_nan=False)]


def normalized_vector(value, message):
    if not all(math.isfinite(x) for x in value):
        raise ValueError(message)
    largest = max(abs(x) for x in value)
    if largest == 0:
        raise ValueError(message)
    scaled = tuple(x / largest for x in value)
    length = math.hypot(*scaled)
    if largest < 1e-8 / length:
        raise ValueError(message)
    return tuple(x / length for x in scaled)


class Patch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    point: tuple[Finite, Finite, Finite]
    radius: Annotated[Finite, Field(gt=0, le=1000)]
    normal: tuple[Finite, Finite, Finite]

    @field_validator("normal")
    @classmethod
    def nonzero_normal(cls, value):
        return normalized_vector(value, "A patch needs a finite, nonzero surface normal.")


class PrintSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    walls: int = Field(default=3, ge=1, le=20)
    top_layers: int = Field(default=4, ge=0, le=30)
    bottom_layers: int = Field(default=4, ge=0, le=30)
    infill: Finite = Field(default=20, ge=0, le=100)
    orientation: Literal["z", "x", "y"] = "z"
    line_width_mm: Finite = Field(default=.45, ge=.1, le=2)
    layer_height_mm: Finite = Field(default=.2, ge=.05, le=1)


class SimulationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_id: str = Field(min_length=1, max_length=64)
    material_id: str = Field(default="generic-pla", max_length=100)
    bond_pieces: bool = False
    mesh_detail: Literal['standard', 'fine'] = 'standard'
    print_settings: PrintSettings = Field(default_factory=PrintSettings)
    fixtures: list[Patch] = Field(min_length=1, max_length=160)
    load: Patch
    direction: tuple[Finite, Finite, Finite]
    magnitude: Finite = Field(gt=0, le=100000)
    unit: Literal["N", "lbf", "kg", "stone"] = "lbf"

    @field_validator("direction")
    @classmethod
    def nonzero_direction(cls, value):
        return normalized_vector(value, "Drag the force arrow or choose a finite, nonzero direction.")


def force_newtons(magnitude: float, unit: str) -> float:
    return magnitude * {"N": 1.0, "lbf": 4.4482216152605, "kg": 9.80665, "stone": 14 * 4.4482216152605}[unit]
