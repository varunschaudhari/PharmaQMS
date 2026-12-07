import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Capa, CapaDocument } from './schemas/capa.schema';
import { ChangeRequest, ChangeRequestDocument } from './schemas/change-request.schema';
import { Deviation, DeviationDocument } from './schemas/deviation.schema';

// PLT-4 segregation of duties (decision recorded 2026-12-07 with the developer): the originator of
// a quality record never approves or rejects it — the deviation's investigator its closure
// (DEV-6), the CAPA's owner its plan (CAPA-3), the change request's initiator the change (CHG-3).
// Whoever submits it for approval is NOT excluded: in these modules that is often QA passing the
// record on (e.g. the QA Head who classifies a change's risk also signs its first approval step).
// Registered into WorkflowExcludedApproversRegistry by QualityModule; every query tenant-scoped.
@Injectable()
export class QualityWorkflowOriginators {
  constructor(
    @InjectModel(Deviation.name) private readonly deviationModel: Model<DeviationDocument>,
    @InjectModel(Capa.name) private readonly capaModel: Model<CapaDocument>,
    @InjectModel(ChangeRequest.name) private readonly changeRequestModel: Model<ChangeRequestDocument>,
  ) {}

  async deviationInvestigator(tenantId: string, deviationId: string): Promise<string[]> {
    if (!Types.ObjectId.isValid(deviationId)) return [];
    const deviation = await this.deviationModel.findOne({ tenantId, _id: deviationId }, { investigatorUserId: 1 }).lean();
    return deviation?.investigatorUserId ? [deviation.investigatorUserId] : [];
  }

  async capaOwner(tenantId: string, capaId: string): Promise<string[]> {
    if (!Types.ObjectId.isValid(capaId)) return [];
    const capa = await this.capaModel.findOne({ tenantId, _id: capaId }, { ownerUserId: 1 }).lean();
    return capa?.ownerUserId ? [capa.ownerUserId] : [];
  }

  async changeInitiator(tenantId: string, changeId: string): Promise<string[]> {
    if (!Types.ObjectId.isValid(changeId)) return [];
    const change = await this.changeRequestModel.findOne({ tenantId, _id: changeId }, { initiatorUserId: 1 }).lean();
    return change?.initiatorUserId ? [change.initiatorUserId] : [];
  }
}
